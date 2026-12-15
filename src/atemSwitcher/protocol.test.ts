import { describe, expect, it, jest } from '@jest/globals';
import { AtemMessage, atemChannel, parseAtemMessage, stampAtemMessage } from './protocol';

const status = {
  type: 'status' as const,
  address: '192.168.10.240',
  state: 'connected' as const,
  model: 'ATEM Mini Pro',
  inputs: [{ id: 1, name: 'Camera 1' }],
  program: 1,
  computer: 'OBS-PC',
};

describe('parseAtemMessage', () => {
  it('reads every message type', () => {
    for (const payload of [
      { type: 'discover' as const },
      { type: 'connect' as const, address: '192.168.10.240' },
      { type: 'switch' as const, input: 2, transition: 'auto' as const },
      status,
      { ...status, state: 'connecting' as const, inputs: [], program: undefined, error: 'No answer' },
    ]) {
      const message = stampAtemMessage(payload, 'someone');
      expect(parseAtemMessage(JSON.parse(JSON.stringify(message)))).toEqual(JSON.parse(JSON.stringify(message)));
    }
  });

  it('ignores other apps, other versions and malformed messages', () => {
    const ok = stampAtemMessage({ type: 'switch', input: 2, transition: 'cut' }, 'someone');
    for (const data of [
      undefined,
      'switch',
      { ...ok, app: 'ftc-lan-camera' },
      { ...ok, v: 2 },
      { ...ok, from: 7 },
      { ...ok, type: 'reboot' },
      { ...ok, input: -1 },
      { ...ok, input: 1.5 },
      { ...ok, input: '2' },
      { ...ok, transition: 'wipe' },
      stampAtemMessage({ ...status, inputs: [{ id: 1 }] } as never, 'helper'),
      stampAtemMessage({ ...status, state: 'asleep' } as never, 'helper'),
      stampAtemMessage({ ...status, computer: undefined } as never, 'helper'),
      { ...stampAtemMessage({ type: 'connect', address: '' }, 'someone'), address: 5 },
    ])
      expect(parseAtemMessage(data)).toBeUndefined();
  });
});

describe('atemChannel', () => {
  it('broadcasts stamped messages and hears everyone else\'s', async () => {
    const broadcast = jest.fn(async (_eventData: Record<string, unknown>) => ({}));
    let deliver: (data: unknown) => void = () => undefined;
    const unsubscribed = jest.fn();
    const channel = atemChannel('me', broadcast, handler => { deliver = handler; return unsubscribed; });

    await channel.send({ type: 'discover' });
    expect(broadcast).toHaveBeenCalledWith(stampAtemMessage({ type: 'discover' }, 'me'));

    const received: AtemMessage[] = [];
    const unsubscribe = channel.subscribe(message => received.push(message));
    const theirs = stampAtemMessage(status, 'helper');
    deliver(theirs);
    deliver(stampAtemMessage({ type: 'discover' }, 'me'));
    deliver({ app: 'another-app' });
    expect(received).toEqual([theirs]);
    unsubscribe();
    expect(unsubscribed).toHaveBeenCalled();
  });
});
