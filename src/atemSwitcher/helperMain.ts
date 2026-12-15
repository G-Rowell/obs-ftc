// The ATEM helper program, bundled into build/atem-helper.cjs by scripts/build-atem-helper.mjs and
// run with Node.js on a computer that reaches OBS and the ATEM (usually the OBS computer). It connects
// to OBS like a LAN camera page does, then waits for the dashboard to say which ATEM to use and what
// to switch to (see protocol.ts).
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import OBSWebSocket, { EventSubscription } from 'obs-websocket-js';
import { createAtemDevice } from './atemDevice';
import { startAtemHelper } from './helper';
import { USAGE, parseHelperArgs } from './helperCli';
import { atemChannel } from './protocol';

const RETRY_MS = 5000;
// A connection that neither opens nor fails in this time is given up on and tried again.
const CONNECT_TIMEOUT_MS = 10000;
const AUTHENTICATION_FAILED = 4009;

const log = (line: string) => console.log(`[${new Date().toLocaleTimeString()}] ${line}`);
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const describe = (error: unknown) => error instanceof Error ? error.message : String(error);

// Reads a line from the terminal without showing it.
const askHidden = (question: string) => new Promise<string>(resolve => {
  const { stdin, stdout } = process;
  stdout.write(question);
  stdin.setRawMode(true);
  stdin.setEncoding('utf8');
  stdin.resume();
  let value = '';
  const onData = (chunk: string) => {
    for (const char of chunk) {
      if (char === '\r' || char === '\n') {
        stdin.off('data', onData);
        stdin.setRawMode(false);
        stdin.pause();
        stdout.write('\n');
        resolve(value);
        return;
      }
      if (char === '\u0003') { // Ctrl+C
        stdout.write('\n');
        process.exit(130);
      }
      value = char === '\u007f' || char === '\b' ? value.slice(0, -1) : value + char;
    }
  };
  stdin.on('data', onData);
});

const main = async () => {
  const args = parseHelperArgs(process.argv.slice(2), process.env);
  if (args.help) {
    console.log(USAGE);
    return;
  }
  const { obsUrl } = args;
  let password = args.password;

  console.log('FTC OBS dashboard: ATEM helper. Leave this window open during the event; Ctrl+C stops it.');
  const obs = new OBSWebSocket();
  const device = createAtemDevice();
  const channel = atemChannel(
    randomUUID(),
    message => obs.call('BroadcastCustomEvent', { eventData: { ...message } }),
    handler => {
      // OBS delivers the broadcast data itself as the event, not inside `eventData` as the types say.
      obs.on('CustomEvent', handler);
      return () => { obs.off('CustomEvent', handler); };
    },
  );
  const helper = startAtemHelper(channel, device, { computer: hostname(), log });

  let identified = false;
  let stopping = false;

  const connect = async () => {
    let reported = '';
    while (!stopping) {
      try {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          obs.connect(obsUrl, password, { eventSubscriptions: EventSubscription.General }),
          new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('no answer')), CONNECT_TIMEOUT_MS); }),
        ]).catch(async error => {
          await obs.disconnect().catch(() => undefined);
          throw error;
        }).finally(() => clearTimeout(timer));
        identified = true;
        log(`Connected to OBS at ${obsUrl}. Pick the ATEM in the dashboard's ATEM Switcher section.`);
        helper.announce();
        return;
      } catch (error) {
        if ((error as { code?: unknown }).code === AUTHENTICATION_FAILED && process.stdin.isTTY) {
          if (password) log('OBS did not accept that password.');
          password = await askHidden('OBS WebSocket password (Tools > WebSocket Server Settings in OBS): ');
          continue;
        }
        const problem = (error as { code?: unknown }).code === AUTHENTICATION_FAILED
          ? 'OBS did not accept the password. Pass it with --password or the OBS_PASSWORD environment variable.'
          : `Unable to reach OBS at ${obsUrl} (${describe(error) || 'no answer'}). Check that OBS is running with its WebSocket server on (Tools > WebSocket Server Settings).`;
        if (problem !== reported) log(`${problem} Trying again every ${RETRY_MS / 1000} seconds.`);
        reported = problem;
        await sleep(RETRY_MS);
      }
    }
  };

  obs.on('ConnectionClosed', () => {
    if (!identified || stopping) return;
    identified = false;
    log('Lost the connection to OBS. Reconnecting...');
    sleep(1000).then(connect);
  });

  const stop = async () => {
    if (stopping) process.exit(1);
    stopping = true;
    helper.stop();
    await Promise.all([device.close(), obs.disconnect().catch(() => undefined)]);
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  await connect();
};

main().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
