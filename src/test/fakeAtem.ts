// A pretend ATEM switcher on UDP, for testing the ATEM helper without one. It speaks just enough of
// the ATEM protocol for atem-connection: the handshake, its state (version, model, topology, inputs,
// program and preview), keepalives, acknowledgements, and the commands that change program and preview
// (CPgI, CPvI, DCut, DAut; an auto transition happens at once). Used by the unit tests and the e2e
// tests (e2e/atemSwitcher.spec.ts).
import { RemoteInfo, createSocket } from 'node:dgram';

const ACK_REQUEST = 0x01;
const NEW_SESSION_ID = 0x02;
const ACK_REPLY = 0x10;
const HEADER = 12;
const KEEPALIVE_MS = 500;

export interface FakeAtemInput {
  id: number;
  name: string;
  // InternalPortType: 0 external (a camera), 1 black, 2 color bars, 3 color, 4 media player...
  internal?: number;
  // Can it go on program on the first M/E (MeAvailability.Me1)?
  onProgram?: boolean;
}

// Like an ATEM Mini Pro's sources, with its four HDMI inputs.
export const FAKE_ATEM_INPUTS: FakeAtemInput[] = [
  { id: 0, name: 'Black', internal: 1 },
  { id: 1, name: 'Camera 1' },
  { id: 2, name: 'Camera 2' },
  { id: 3, name: 'Camera 3' },
  { id: 4, name: 'Camera 4' },
  { id: 1000, name: 'Color Bars', internal: 2 },
  { id: 2001, name: 'Color 1', internal: 3 },
  { id: 3010, name: 'Media Player 1', internal: 4 },
  { id: 3011, name: 'Media Player 1 Key', internal: 5, onProgram: false },
  { id: 10010, name: 'Program', internal: 128, onProgram: false },
];

export interface FakeAtem {
  port: number;
  // What to type as the ATEM's address: 127.0.0.1:port.
  address: string;
  program: () => number;
  preview: () => number;
  // The commands received, by their four-letter names, in order.
  received: string[];
  // Clients that have completed the handshake.
  clients: () => number;
  close: () => Promise<void>;
}

interface Session {
  rinfo: RemoteInfo;
  id: number;
  nextPacketId: number;
  lastReceived: number;
  ready: boolean;
}

const command = (name: string, body: Buffer) => {
  const header = Buffer.alloc(8);
  header.writeUInt16BE(8 + body.length, 0);
  header.write(name, 4, 4, 'ascii');
  return Buffer.concat([header, body]);
};

const text = (value: string, length: number) => {
  const buffer = Buffer.alloc(length);
  buffer.write(value, 0, length - 1, 'utf8');
  return buffer;
};

const meInput = (name: 'PrgI' | 'PrvI', input: number) => {
  const body = Buffer.alloc(4);
  body.writeUInt16BE(input, 2);
  return command(name, body);
};

const initialState = (model: string, inputs: FakeAtemInput[], program: number, preview: number) => {
  // Protocol 2.30 (ATEM firmware 8.1.1).
  const version = Buffer.alloc(4);
  version.writeUInt16BE(2, 0);
  version.writeUInt16BE(30, 2);
  // Model 14 is the ATEM Mini Pro.
  const product = Buffer.alloc(44);
  product.write(model, 0, 39, 'utf8');
  product.writeUInt8(14, 40);
  // One M/E; the rest do not matter here.
  const topology = Buffer.alloc(24);
  topology.writeUInt8(1, 0);
  topology.writeUInt8(inputs.length, 1);
  const inputCommands = inputs.map(input => {
    const body = Buffer.alloc(36);
    body.writeUInt16BE(input.id, 0);
    text(input.name, 20).copy(body, 2);
    text(input.name.slice(0, 4), 4).copy(body, 22);
    body.writeUInt8(1, 26);
    body.writeUInt16BE(input.internal ? 0x100 : 0x2, 30);
    body.writeUInt8(input.internal ?? 0, 32);
    body.writeUInt8(input.onProgram === false ? 0 : 1, 35);
    return command('InPr', body);
  });
  return Buffer.concat([
    command('_ver', version),
    command('_pin', product),
    command('_top', topology),
    ...inputCommands,
    meInput('PrgI', program),
    meInput('PrvI', preview),
    command('InCm', Buffer.alloc(4)),
  ]);
};

export const startFakeAtem = ({ model = 'ATEM Mini Pro', inputs = FAKE_ATEM_INPUTS, program = 1, preview = 2 } = {}) =>
  new Promise<FakeAtem>((resolve, reject) => {
    const socket = createSocket('udp4');
    const sessions = new Map<string, Session>();
    const received: string[] = [];
    let nextSessionId = 0x8001;

    const send = (session: Session, flags: number, payload: Buffer = Buffer.alloc(0), ackId = 0, packetId = 0) => {
      const packet = Buffer.alloc(HEADER + payload.length);
      packet.writeUInt16BE((flags << 11) | packet.length, 0);
      packet.writeUInt16BE(session.id, 2);
      packet.writeUInt16BE(ackId, 4);
      packet.writeUInt16BE(packetId, 10);
      payload.copy(packet, HEADER);
      socket.send(packet, session.rinfo.port, session.rinfo.address);
    };

    // A packet the client has to acknowledge (state, or an empty keepalive).
    const sendReliable = (session: Session, payload?: Buffer) => {
      send(session, ACK_REQUEST, payload, 0, session.nextPacketId);
      session.nextPacketId = (session.nextPacketId + 1) % 0x8000;
    };

    const broadcast = (payload: Buffer) => sessions.forEach(session => session.ready && sendReliable(session, payload));

    const apply = (name: string, body: Buffer) => {
      received.push(name);
      if (name === 'CPgI') {
        program = body.readUInt16BE(2);
        broadcast(meInput('PrgI', program));
      } else if (name === 'CPvI') {
        preview = body.readUInt16BE(2);
        broadcast(meInput('PrvI', preview));
      } else if (name === 'DCut' || name === 'DAut') {
        [program, preview] = [preview, program];
        broadcast(Buffer.concat([meInput('PrgI', program), meInput('PrvI', preview)]));
      }
    };

    socket.on('message', (packet, rinfo) => {
      if (packet.length < HEADER) return;
      const flags = packet.readUInt8(0) >> 3;
      const packetId = packet.readUInt16BE(10);
      const key = `${rinfo.address}:${rinfo.port}`;

      if (flags & NEW_SESSION_ID) {
        const session: Session = { rinfo, id: nextSessionId++, nextPacketId: 1, lastReceived: 0, ready: false };
        sessions.set(key, session);
        // Accepts the connection (payload 0x02); the client acknowledges, then gets the state.
        const accept = Buffer.alloc(8);
        accept.writeUInt8(0x02, 0);
        send(session, NEW_SESSION_ID, accept);
        return;
      }
      const session = sessions.get(key);
      if (!session) return;

      if ((flags & ACK_REPLY) && !session.ready) {
        session.ready = true;
        sendReliable(session, initialState(model, inputs, program, preview));
      }
      if (flags & ACK_REQUEST) {
        send(session, ACK_REPLY, undefined, packetId);
        // A resent packet was handled already.
        if (packetId === session.lastReceived) return;
        session.lastReceived = packetId;
        let offset = HEADER;
        while (offset + 8 <= packet.length) {
          const length = packet.readUInt16BE(offset);
          if (length < 8) break;
          apply(packet.toString('ascii', offset + 4, offset + 8), packet.subarray(offset + 8, offset + length));
          offset += length;
        }
      }
    });

    const keepalive = setInterval(() => sessions.forEach(session => session.ready && sendReliable(session)), KEEPALIVE_MS);

    socket.on('error', reject);
    socket.bind(0, '127.0.0.1', () => {
      const { port } = socket.address();
      resolve({
        port,
        address: `127.0.0.1:${port}`,
        program: () => program,
        preview: () => preview,
        received,
        clients: () => [...sessions.values()].filter(session => session.ready).length,
        close: () => new Promise(done => {
          clearInterval(keepalive);
          socket.close(() => done());
        }),
      });
    });
  });
