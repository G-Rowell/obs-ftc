import { AtemChannel, AtemStatus, AtemTransition } from './protocol';

// What the helper does: use the ATEM the dashboard names, switch it when asked, and keep the
// dashboard told how it is going. The ATEM itself is behind AtemDevice (atemDevice.ts), so this runs
// the same against a pretend one in the tests.

export interface AtemDevice {
  // Connects to the ATEM at `address` (host, or host:port), dropping any other; '' drops it.
  use: (address: string) => Promise<void>;
  status: () => Omit<AtemStatus, 'computer'>;
  // Rejects with the reason when the ATEM is not connected or has no such input.
  switchTo: (input: number, transition: AtemTransition) => Promise<void>;
  // Called whenever status() may have changed.
  onChange: (listener: () => void) => void;
  close: () => Promise<void>;
}

export interface AtemHelperOptions {
  computer: string;
  log?: (line: string) => void;
  presenceIntervalMs?: number;
  // Status changes come in bursts while the ATEM sends its state, so they are sent once it settles.
  settleMs?: number;
}

export interface AtemHelper {
  // Sends the status now, as when (re)connecting to OBS.
  announce: () => void;
  stop: () => void;
}

export const PRESENCE_INTERVAL_MS = 5000;

const describe = (error: unknown) => error instanceof Error ? error.message : String(error);

export const startAtemHelper = (channel: AtemChannel, device: AtemDevice, options: AtemHelperOptions): AtemHelper => {
  const { computer, log = () => undefined, presenceIntervalMs = PRESENCE_INTERVAL_MS, settleMs = 100 } = options;
  // Why the last switch failed, until one works or the ATEM changes.
  let switchError: string | undefined;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  let lastLogged = '';

  const status = (): AtemStatus => {
    const current = device.status();
    return { ...current, error: switchError ?? current.error, computer };
  };

  const logChange = (current: AtemStatus) => {
    const line = current.state === 'idle' ? 'Not using an ATEM.'
      : current.state === 'connected' ? `Connected to ${current.model || 'the ATEM'} at ${current.address}.`
      : `Connecting to the ATEM at ${current.address}...${current.error ? ` ${current.error}` : ''}`;
    if (line !== lastLogged) log(line);
    lastLogged = line;
  };

  const announce = () => {
    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = undefined;
    const current = status();
    logChange(current);
    channel.send({ type: 'status', ...current }).catch(() => undefined);
  };

  // A failed switch stops mattering once the ATEM is back.
  let lastState = device.status().state;
  device.onChange(() => {
    const { state } = device.status();
    if (state !== lastState && state === 'connected') switchError = undefined;
    lastState = state;
    if (!settleTimer) settleTimer = setTimeout(announce, settleMs);
  });

  const unsubscribe = channel.subscribe(message => {
    if (message.type === 'discover') {
      announce();
    } else if (message.type === 'connect') {
      if (message.address.trim() === device.status().address) {
        announce();
        return;
      }
      switchError = undefined;
      device.use(message.address).catch(error => log(`Unable to use the ATEM at ${message.address}: ${describe(error)}`)).finally(announce);
    } else if (message.type === 'switch') {
      const name = device.status().inputs.find(input => input.id === message.input)?.name;
      const label = name ? `${message.input} (${name})` : String(message.input);
      device.switchTo(message.input, message.transition).then(
        () => {
          switchError = undefined;
          log(`Switched to input ${label}${message.transition === 'auto' ? ' with the ATEM\'s transition' : ''}.`);
        },
        error => {
          switchError = `Unable to switch to input ${label}: ${describe(error)}`;
          log(switchError);
        },
      ).finally(announce);
    }
  });

  const presence = setInterval(announce, presenceIntervalMs);
  announce();

  return {
    announce,
    stop: () => {
      unsubscribe();
      clearInterval(presence);
      if (settleTimer) clearTimeout(settleTimer);
    },
  };
};
