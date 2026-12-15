// Stands in for the threadedclass package in the ATEM helper bundle (scripts/build-atem-helper.mjs)
// and in the unit tests (jest.config.js). atem-connection uses threadedclass only to run its UDP
// socket (AtemSocketChild) in a worker thread, loading it by file path, which a single-file bundle
// cannot do. The helper asks for no worker (disableMultithreaded), so this creates the socket in this
// thread, which is what threadedclass does then too. Matches atem-connection 3.11's use of it
// (lib/atemSocket.js), which is why that version is pinned in package.json.
import { AtemSocketChild } from 'atem-connection/dist/lib/atemSocketChild';

type SocketArgs = ConstructorParameters<typeof AtemSocketChild>;

export const threadedClass = async (_module: string, exportName: string, args: unknown[]) => {
  if (exportName !== 'AtemSocketChild')
    throw new Error(`The ATEM helper cannot load ${exportName}`);
  return new AtemSocketChild(...(args as SocketArgs));
};

// The thread events ('restarted', 'thread_closed') never happen without a thread, and there is no
// thread to close.
export const ThreadedClassManager = {
  onEvent: () => ({ stop: () => undefined }),
  destroy: async () => undefined,
};
