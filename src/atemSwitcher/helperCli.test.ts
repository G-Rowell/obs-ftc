/**
 * @jest-environment node
 */
import { describe, expect, it } from '@jest/globals';
import { normalizeObsUrl, parseHelperArgs } from './helperCli';

describe('normalizeObsUrl', () => {
  it('accepts the address as people type it', () => {
    expect(normalizeObsUrl('ws://localhost:4455')).toBe('ws://localhost:4455');
    expect(normalizeObsUrl('192.168.1.10')).toBe('ws://192.168.1.10:4455');
    expect(normalizeObsUrl(' 192.168.1.10:4460 ')).toBe('ws://192.168.1.10:4460');
    expect(normalizeObsUrl('ws://obs-pc/')).toBe('ws://obs-pc:4455');
    expect(normalizeObsUrl('wss://obs.example:443')).toBe('wss://obs.example');
  });
});

describe('parseHelperArgs', () => {
  it('connects to OBS on this computer by default', () => {
    expect(parseHelperArgs([], {})).toEqual({ help: false, obsUrl: 'ws://localhost:4455', password: undefined });
  });

  it('takes the OBS address and password, or the password from OBS_PASSWORD', () => {
    expect(parseHelperArgs(['--obs', '192.168.1.10:4460', '--password', 'secret'], { OBS_PASSWORD: 'other' }))
      .toEqual({ help: false, obsUrl: 'ws://192.168.1.10:4460', password: 'secret' });
    expect(parseHelperArgs(['--obs=obs-pc'], { OBS_PASSWORD: 'from-env' }))
      .toEqual({ help: false, obsUrl: 'ws://obs-pc:4455', password: 'from-env' });
    expect(parseHelperArgs([], { OBS_PASSWORD: '' })).toEqual({ help: false, obsUrl: 'ws://localhost:4455', password: undefined });
  });

  it('shows help, and refuses options it does not know', () => {
    expect(parseHelperArgs(['-h'], {})).toEqual({ help: true });
    expect(parseHelperArgs(['--help'], {})).toEqual({ help: true });
    expect(() => parseHelperArgs(['--atem', '1.2.3.4'], {})).toThrow();
  });
});
