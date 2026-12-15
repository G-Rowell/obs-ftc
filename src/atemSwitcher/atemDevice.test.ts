/**
 * @jest-environment node
 */
// The ATEM device against a pretend ATEM on UDP (src/test/fakeAtem.ts), through atem-connection as
// the helper bundle runs it.
import { afterEach, describe, expect, it } from '@jest/globals';
import { createAtemDevice, parseAtemAddress } from './atemDevice';
import { AtemDevice } from './helper';
import { FakeAtem, startFakeAtem } from '../test/fakeAtem';

const waitFor = async (check: () => boolean, timeoutMs = 5000) => {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('Timed out');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
};

describe('parseAtemAddress', () => {
  it('uses the ATEM port unless one is given', () => {
    expect(parseAtemAddress(' 192.168.10.240 ')).toEqual({ host: '192.168.10.240', port: 9910 });
    expect(parseAtemAddress('127.0.0.1:12345')).toEqual({ host: '127.0.0.1', port: 12345 });
    expect(parseAtemAddress('atem.local')).toEqual({ host: 'atem.local', port: 9910 });
  });
});

describe('createAtemDevice', () => {
  let atem: FakeAtem | undefined;
  let device: AtemDevice | undefined;

  afterEach(async () => {
    await device?.close();
    await atem?.close();
    device = atem = undefined;
  });

  const connect = async () => {
    atem = await startFakeAtem({ program: 1, preview: 2 });
    device = createAtemDevice();
    let changes = 0;
    device.onChange(() => changes++);
    await device.use(atem.address);
    await waitFor(() => device!.status().state === 'connected' && device!.status().program === 1);
    expect(changes).toBeGreaterThan(0);
    return { atem, device };
  };

  it('starts with no ATEM', () => {
    device = createAtemDevice();
    expect(device.status()).toEqual({ address: '', state: 'idle', model: '', inputs: [] });
  });

  it('reads the model, the inputs that can go on program, and the program input', async () => {
    const { atem, device } = await connect();
    expect(device.status()).toEqual({
      address: atem.address,
      state: 'connected',
      model: 'ATEM Mini Pro',
      inputs: [
        { id: 0, name: 'Black' },
        { id: 1, name: 'Camera 1' },
        { id: 2, name: 'Camera 2' },
        { id: 3, name: 'Camera 3' },
        { id: 4, name: 'Camera 4' },
        { id: 1000, name: 'Color Bars' },
        { id: 2001, name: 'Color 1' },
        { id: 3010, name: 'Media Player 1' },
      ],
      program: 1,
    });
  });

  it('cuts to an input', async () => {
    const { atem, device } = await connect();
    await device.switchTo(3, 'cut');
    expect(atem.program()).toBe(3);
    expect(atem.received).toEqual(['CPgI']);
    await waitFor(() => device.status().program === 3);
  });

  it('uses the ATEM\'s transition for auto, unless the input is already on program', async () => {
    const { atem, device } = await connect();
    await device.switchTo(4, 'auto');
    expect(atem.received).toEqual(['CPvI', 'DAut']);
    expect(atem.program()).toBe(4);
    await waitFor(() => device.status().program === 4);

    await device.switchTo(4, 'auto');
    expect(atem.received).toEqual(['CPvI', 'DAut']);
  });

  it('refuses an input the ATEM does not have, or cannot put on program', async () => {
    const { atem, device } = await connect();
    await expect(device.switchTo(7, 'cut')).rejects.toThrow('The ATEM has no input 7.');
    await expect(device.switchTo(10010, 'cut')).rejects.toThrow('The ATEM has no input 10010.');
    expect(atem.received).toEqual([]);
  });

  it('refuses to switch before it is connected', async () => {
    device = createAtemDevice();
    await expect(device.switchTo(1, 'cut')).rejects.toThrow('No ATEM to switch.');
  });

  it('says when the ATEM does not answer', async () => {
    // A port with nothing behind it: take one from a fake ATEM, then close it.
    const gone = await startFakeAtem();
    await gone.close();
    device = createAtemDevice({ noAnswerMs: 300 });
    await device.use(gone.address);
    expect(device.status()).toEqual({ address: gone.address, state: 'connecting', model: '', inputs: [], error: undefined });
    await waitFor(() => device!.status().error !== undefined);
    expect(device.status().error).toBe(`No answer from the ATEM at ${gone.address}. Check its address, that it is on, and that this computer is on the same network.`);
    await expect(device.switchTo(1, 'cut')).rejects.toThrow(`Not connected to the ATEM at ${gone.address}.`);
  });

  it('lets go of the ATEM when told to use none', async () => {
    const { atem, device } = await connect();
    await device.use('');
    expect(device.status()).toEqual({ address: '', state: 'idle', model: '', inputs: [] });
    await device.use(atem.address);
    await waitFor(() => device.status().state === 'connected');
    expect(atem.clients()).toBe(2);
  });
});
