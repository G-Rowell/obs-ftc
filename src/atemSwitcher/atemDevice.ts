import { Atem, AtemConnectionStatus, AtemState, Enums } from 'atem-connection';
import { AtemDevice } from './helper';
import { AtemInput, AtemStatus, AtemTransition } from './protocol';

// An ATEM switcher, through atem-connection (Node only: it talks to the ATEM over UDP).

export const DEFAULT_ATEM_PORT = 9910;

// After this long without an answer, the status says so (atem-connection keeps trying regardless).
export const NO_ANSWER_MS = 5000;

// "host" or "host:port". ATEMs only speak IPv4.
export const parseAtemAddress = (address: string): { host: string; port: number } => {
  const match = /^(.*):(\d+)$/.exec(address.trim());
  return match ? { host: match[1], port: Number(match[2]) } : { host: address.trim(), port: DEFAULT_ATEM_PORT };
};

// The sources the first M/E can put on program (cameras, black, bars, colors, media players...).
export const programInputs = (state: Readonly<AtemState>): AtemInput[] =>
  Object.values(state.inputs)
    .filter(input => input !== undefined && (input.meAvailability & Enums.MeAvailability.Me1) !== 0)
    .map(input => ({ id: input!.inputId, name: input!.longName }))
    .sort((a, b) => a.id - b.id);

// Changes to these parts of the ATEM's state show in the status.
const MATTERS = /^(info|inputs|video\.mixEffects\.0)(\.|$)/;

export const createAtemDevice = ({ noAnswerMs = NO_ANSWER_MS } = {}): AtemDevice => {
  let atem: Atem | undefined;
  let address = '';
  let noAnswer = false;
  let noAnswerTimer: ReturnType<typeof setTimeout> | undefined;
  const listeners: (() => void)[] = [];
  const changed = () => listeners.forEach(listener => listener());

  const connected = () => atem?.status === AtemConnectionStatus.CONNECTED ? atem : undefined;

  const waitForAnswer = () => {
    if (noAnswerTimer) clearTimeout(noAnswerTimer);
    noAnswer = false;
    noAnswerTimer = setTimeout(() => {
      noAnswerTimer = undefined;
      if (connected()) return;
      noAnswer = true;
      changed();
    }, noAnswerMs);
  };

  const drop = async () => {
    if (noAnswerTimer) clearTimeout(noAnswerTimer);
    noAnswerTimer = undefined;
    noAnswer = false;
    const old = atem;
    atem = undefined;
    if (old) {
      old.removeAllListeners();
      await old.destroy().catch(() => undefined);
    }
  };

  const use = async (next: string) => {
    next = next.trim();
    if (next === address) return;
    await drop();
    address = next;
    if (next) {
      const { host, port } = parseAtemAddress(next);
      // In this thread: the helper is bundled into one file, which a worker thread could not load.
      const created = new Atem({ disableMultithreaded: true, disableExitHandlers: true });
      atem = created;
      created.on('connected', () => {
        if (noAnswerTimer) clearTimeout(noAnswerTimer);
        noAnswerTimer = undefined;
        noAnswer = false;
        changed();
      });
      created.on('disconnected', () => {
        waitForAnswer();
        changed();
      });
      created.on('stateChanged', (_state, paths) => {
        if (paths.some(path => MATTERS.test(path))) changed();
      });
      // Errors are about single commands from the ATEM; the connection carries on.
      created.on('error', () => undefined);
      waitForAnswer();
      await created.connect(host, port);
    }
    changed();
  };

  const status = (): Omit<AtemStatus, 'computer'> => {
    if (!atem) return { address, state: 'idle', model: '', inputs: [] };
    const live = connected();
    const state = live?.state;
    if (!live || !state)
      return {
        address,
        state: 'connecting',
        model: '',
        inputs: [],
        error: noAnswer ? `No answer from the ATEM at ${address}. Check its address, that it is on, and that this computer is on the same network.` : undefined,
      };
    return {
      address,
      state: 'connected',
      model: state.info.productIdentifier ?? '',
      inputs: programInputs(state),
      program: state.video.mixEffects[0]?.programInput,
    };
  };

  const switchTo = async (input: number, transition: AtemTransition) => {
    const live = connected();
    if (!live?.state) throw new Error(address ? `Not connected to the ATEM at ${address}.` : 'No ATEM to switch.');
    if (!programInputs(live.state).some(source => source.id === input))
      throw new Error(`The ATEM has no input ${input}.`);
    if (transition === 'cut') {
      await live.changeProgramInput(input);
    } else if (live.state.video.mixEffects[0]?.programInput !== input) {
      await live.changePreviewInput(input);
      await live.autoTransition();
    }
  };

  return {
    use,
    status,
    switchTo,
    onChange: listener => { listeners.push(listener); },
    close: drop,
  };
};
