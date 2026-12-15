import { parseArgs } from 'node:util';

// The ATEM helper's command line: node atem-helper.cjs [--obs ws://host:port] [--password ...]

export const DEFAULT_OBS_URL = 'ws://localhost:4455';
const DEFAULT_OBS_PORT = '4455';

export const USAGE = `Switches cameras on a Blackmagic ATEM for the FTC OBS dashboard.

Usage: node atem-helper.cjs [--obs ws://host:port] [--password password]

  --obs       OBS's WebSocket server (default ${DEFAULT_OBS_URL}). Run the helper on the OBS
              computer and leave this out, or name the OBS computer to run it on another one.
  --password  OBS's WebSocket password (Tools > WebSocket Server Settings). Also read from the
              OBS_PASSWORD environment variable; otherwise the helper asks for it.

Pick the ATEM and which input shows each field in the dashboard's ATEM Switcher section.`;

// Accepts ws://host:port, host:port or host, as people type it.
export const normalizeObsUrl = (value: string): string => {
  const trimmed = value.trim();
  const withScheme = /^wss?:\/\//i.test(trimmed) ? trimmed : `ws://${trimmed}`;
  const url = new URL(withScheme);
  // URL drops a port that is the scheme's default (wss://host:443), which was still typed.
  if (!/^wss?:\/\/(\[[^\]]*\]|[^/:]*):\d+/i.test(withScheme)) url.port = DEFAULT_OBS_PORT;
  return `${url.protocol}//${url.host}`;
};

export type HelperArgs =
  | { help: true }
  | { help: false; obsUrl: string; password?: string };

export const parseHelperArgs = (args: string[], env: Record<string, string | undefined>): HelperArgs => {
  const { values } = parseArgs({
    args,
    options: {
      obs: { type: 'string' },
      password: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) return { help: true };
  return {
    help: false,
    obsUrl: normalizeObsUrl(values.obs ?? DEFAULT_OBS_URL),
    password: values.password ?? (env.OBS_PASSWORD || undefined),
  };
};
