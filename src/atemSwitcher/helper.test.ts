import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { AtemDevice, startAtemHelper } from './helper';
import { AtemChannel, AtemMessage, AtemPayload, AtemStatus, AtemTransition, stampAtemMessage } from './protocol';

type DeviceStatus = Omit<AtemStatus, 'computer'>;

const CONNECTED: DeviceStatus = {
  address: '192.168.10.240',
  state: 'connected',
  model: 'ATEM Mini Pro',
  inputs: [{ id: 1, name: 'Camera 1' }, { id: 2, name: 'Camera 2' }],
  program: 1,
};

// A pretend ATEM: `use` connects at once; switching works unless `failSwitch` is set.
const fakeDevice = () => {
  let current: DeviceStatus = { address: '', state: 'idle', model: '', inputs: [] };
  const listeners: (() => void)[] = [];
  const set = (next: Partial<DeviceStatus>) => {
    current = { ...current, ...next };
    listeners.forEach(listener => listener());
  };
  const control = { failSwitch: undefined as string | undefined, switched: [] as [number, AtemTransition][] };
  const device = {
    use: jest.fn(async (address: string) => set(address.trim()
      ? { ...CONNECTED, address: address.trim() }
      : { address: '', state: 'idle', model: '', inputs: [], program: undefined })),
    status: () => current,
    switchTo: async (input: number, transition: AtemTransition) => {
      if (control.failSwitch) throw new Error(control.failSwitch);
      control.switched.push([input, transition]);
      set({ program: input });
    },
    onChange: (listener: () => void) => { listeners.push(listener); },
    close: async () => undefined,
  } satisfies AtemDevice;
  return Object.assign(control, { set, device });
};

// The dashboard's side of the channel: what the helper sent, and a way to send it messages.
const fakeChannel = () => {
  const sent: AtemPayload[] = [];
  let handler: (message: AtemMessage) => void = () => undefined;
  const channel: AtemChannel = {
    send: async payload => { sent.push(payload); },
    subscribe: next => { handler = next; return () => { handler = () => undefined; }; },
  };
  return { channel, sent, receive: (payload: AtemPayload) => handler(stampAtemMessage(payload, 'dashboard')) };
};

const statuses = (sent: AtemPayload[]) => sent.filter((payload): payload is Extract<AtemPayload, { type: 'status' }> => payload.type === 'status');
const lastStatus = (sent: AtemPayload[]) => statuses(sent).at(-1);

describe('startAtemHelper', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });

  const start = () => {
    const fake = fakeDevice();
    const { channel, sent, receive } = fakeChannel();
    const log = jest.fn<(line: string) => void>();
    const helper = startAtemHelper(channel, fake.device, { computer: 'OBS-PC', log, presenceIntervalMs: 5000, settleMs: 100 });
    return { fake, sent, receive, log, helper };
  };

  it('announces itself at once, when asked, and every few seconds', () => {
    const { sent, receive, helper } = start();
    expect(sent).toEqual([{ type: 'status', address: '', state: 'idle', model: '', inputs: [], computer: 'OBS-PC' }]);
    receive({ type: 'discover' });
    expect(statuses(sent)).toHaveLength(2);
    jest.advanceTimersByTime(5000);
    expect(statuses(sent)).toHaveLength(3);
    helper.stop();
    jest.advanceTimersByTime(20000);
    receive({ type: 'discover' });
    expect(statuses(sent)).toHaveLength(3);
  });

  it('uses the ATEM the dashboard names, and reports once its state settles', async () => {
    const { fake, sent, receive, log } = start();
    receive({ type: 'connect', address: ' 192.168.10.240 ' });
    await jest.runOnlyPendingTimersAsync();
    expect(fake.device.use).toHaveBeenCalledWith(' 192.168.10.240 ');
    expect(lastStatus(sent)).toEqual({ type: 'status', ...CONNECTED, computer: 'OBS-PC' });
    expect(log).toHaveBeenCalledWith('Connected to ATEM Mini Pro at 192.168.10.240.');

    // The same ATEM again (a dashboard reloading) only gets the status.
    receive({ type: 'connect', address: '192.168.10.240' });
    await jest.runOnlyPendingTimersAsync();
    expect(fake.device.use).toHaveBeenCalledTimes(1);
  });

  it('sends a burst of changes as one status', async () => {
    const { fake, sent } = start();
    sent.length = 0;
    fake.set({ state: 'connecting', address: '192.168.10.240' });
    fake.set({ state: 'connected', model: 'ATEM Mini Pro' });
    fake.set({ program: 3 });
    expect(sent).toEqual([]);
    jest.advanceTimersByTime(100);
    expect(sent).toEqual([{ type: 'status', address: '192.168.10.240', state: 'connected', model: 'ATEM Mini Pro', inputs: [], program: 3, computer: 'OBS-PC' }]);
  });

  it('switches inputs, and reports a switch that fails until one works or the ATEM comes back', async () => {
    const { fake, sent, receive, log } = start();
    receive({ type: 'connect', address: '192.168.10.240' });
    await jest.runOnlyPendingTimersAsync();

    receive({ type: 'switch', input: 2, transition: 'auto' });
    await jest.runOnlyPendingTimersAsync();
    expect(fake.switched).toEqual([[2, 'auto']]);
    expect(lastStatus(sent)).toMatchObject({ program: 2, error: undefined });
    expect(log).toHaveBeenCalledWith('Switched to input 2 (Camera 2) with the ATEM\'s transition.');

    fake.failSwitch = 'Not connected to the ATEM at 192.168.10.240.';
    receive({ type: 'switch', input: 1, transition: 'cut' });
    await jest.runOnlyPendingTimersAsync();
    expect(lastStatus(sent)?.error).toBe('Unable to switch to input 1 (Camera 1): Not connected to the ATEM at 192.168.10.240.');

    // Still showing while the ATEM is away...
    fake.set({ state: 'connecting' });
    await jest.runOnlyPendingTimersAsync();
    expect(lastStatus(sent)?.error).toBe('Unable to switch to input 1 (Camera 1): Not connected to the ATEM at 192.168.10.240.');
    // ...and gone once it is back.
    fake.set({ state: 'connected' });
    await jest.runOnlyPendingTimersAsync();
    expect(lastStatus(sent)?.error).toBeUndefined();

    fake.failSwitch = undefined;
    receive({ type: 'switch', input: 1, transition: 'cut' });
    await jest.runOnlyPendingTimersAsync();
    expect(fake.switched).toEqual([[2, 'auto'], [1, 'cut']]);
    expect(log).toHaveBeenCalledWith('Switched to input 1 (Camera 1).');
  });

  it('logs the ATEM\'s state only when it changes', async () => {
    const { fake, receive, log } = start();
    expect(log.mock.calls).toEqual([['Not using an ATEM.']]);
    receive({ type: 'discover' });
    jest.advanceTimersByTime(10000);
    expect(log).toHaveBeenCalledTimes(1);
    fake.set({ state: 'connecting', address: '192.168.10.240', error: 'No answer from the ATEM at 192.168.10.240.' });
    jest.advanceTimersByTime(100);
    expect(log).toHaveBeenLastCalledWith('Connecting to the ATEM at 192.168.10.240... No answer from the ATEM at 192.168.10.240.');
  });
});
