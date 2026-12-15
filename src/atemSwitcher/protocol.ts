// Messages between the dashboard and the ATEM helper. An ATEM switcher is controlled over UDP, which a
// browser cannot send, so a small program (helperMain.ts) on a computer that reaches both OBS and the
// ATEM switches it for the dashboard. As with the LAN cameras, the messages travel as OBS custom events
// (BroadcastCustomEvent), so the helper only has to reach OBS, and the dashboard needs no other
// connection.

export const ATEM_APP = 'ftc-atem-switcher';
export const ATEM_VERSION = 1;

// cut: straight to the input. auto: the ATEM's own transition (mix, wipe and so on, as set on the ATEM).
export type AtemTransition = 'cut' | 'auto';
export const ATEM_TRANSITIONS: readonly AtemTransition[] = ['cut', 'auto'];

// idle: told to use no ATEM. connecting: trying to reach it (and again after losing it).
export type AtemConnectionState = 'idle' | 'connecting' | 'connected';
const CONNECTION_STATES: readonly AtemConnectionState[] = ['idle', 'connecting', 'connected'];

// A source the ATEM can put on program, by its input number on the ATEM. (Types rather than
// interfaces, here and below, so messages count as the JSON objects OBS custom events carry.)
export type AtemInput = {
  id: number;
  name: string;
};

export type AtemStatus = {
  // The ATEM the helper was told to use (host, or host:port); '' while it has none.
  address: string;
  state: AtemConnectionState;
  // Such as "ATEM Mini Pro", once connected.
  model: string;
  // The sources that can go on program on the first M/E, in input number order. Empty until connected.
  inputs: AtemInput[];
  // The input on program on the first M/E, once connected.
  program?: number;
  // Why the helper cannot reach the ATEM, or why the last switch failed.
  error?: string;
  // The name of the computer the helper runs on, so the dashboard can say where it is.
  computer: string;
};

export type AtemPayload =
  // Dashboard asks every helper for its status now; helpers also send it every few seconds.
  | { type: 'discover' }
  // Dashboard tells the helper which ATEM to use; '' to use none.
  | { type: 'connect'; address: string }
  // Dashboard asks for `input` on program.
  | { type: 'switch'; input: number; transition: AtemTransition }
  | ({ type: 'status' } & AtemStatus);

export type AtemMessage = AtemPayload & { app: typeof ATEM_APP; v: number; from: string };

export const stampAtemMessage = (payload: AtemPayload, from: string): AtemMessage =>
  ({ ...payload, app: ATEM_APP, v: ATEM_VERSION, from });

const isInputNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffff;

const isInput = (value: unknown): value is AtemInput => {
  const input = value as Record<string, unknown> | null;
  return typeof input === 'object' && input !== null && isInputNumber(input.id) && typeof input.name === 'string';
};

const isPayload = (message: Record<string, unknown>): boolean => {
  switch (message.type) {
    case 'discover':
      return true;
    case 'connect':
      return typeof message.address === 'string';
    case 'switch':
      return isInputNumber(message.input) && ATEM_TRANSITIONS.includes(message.transition as AtemTransition);
    case 'status':
      return typeof message.address === 'string'
        && CONNECTION_STATES.includes(message.state as AtemConnectionState)
        && typeof message.model === 'string'
        && Array.isArray(message.inputs) && message.inputs.every(isInput)
        && (message.program === undefined || isInputNumber(message.program))
        && (message.error === undefined || typeof message.error === 'string')
        && typeof message.computer === 'string';
    default:
      return false;
  }
};

// Custom events reach every obs-websocket client, so anything that is not ours is ignored.
export const parseAtemMessage = (data: unknown): AtemMessage | undefined => {
  if (typeof data !== 'object' || data === null) return undefined;
  const message = data as Record<string, unknown>;
  return message.app === ATEM_APP && message.v === ATEM_VERSION && typeof message.from === 'string' && isPayload(message)
    ? message as unknown as AtemMessage
    : undefined;
};

export interface AtemChannel {
  send: (payload: AtemPayload) => Promise<void>;
  // Every ATEM message but our own; returns an unsubscribe.
  subscribe: (handler: (message: AtemMessage) => void) => () => void;
}

// The channel over OBS: `broadcast` sends a BroadcastCustomEvent, `listen` hears CustomEvents.
export const atemChannel = (
  id: string,
  broadcast: (eventData: AtemMessage) => Promise<unknown>,
  listen: (handler: (eventData: unknown) => void) => () => void,
): AtemChannel => ({
  send: payload => broadcast(stampAtemMessage(payload, id)).then(() => undefined),
  subscribe: handler => listen(data => {
    const message = parseAtemMessage(data);
    if (message && message.from !== id) handler(message);
  }),
});
