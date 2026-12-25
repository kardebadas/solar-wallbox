import { createServer, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { RPCServer } from 'ocpp-rpc';
import type { Charger, OcppOptions } from '../contracts.ts';
import type { Peer } from './commands.ts';
import { Wallbox } from './wallbox.ts';

const PROTOCOL = 'ocpp1.6';
const CALL_TIMEOUT_MS = 10_000;   // well inside the 30 s tick

/** Our own server: ocpp-rpc's rejects on a malformed URL and nobody would catch it. */
async function listen(rpc: InstanceType<typeof RPCServer>, port: number): Promise<Server> {
  const http = createServer((_request, response) => response.writeHead(404).end());
  http.on('upgrade', (request, socket, head) => {
    rpc.handleUpgrade(request, socket as Socket, head).catch((error: Error) => {
      console.warn(`ocpp: rejected a connection: ${error.message}`);
      socket.destroy();
    });
  });
  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(port, resolve);
  });
  return http;
}

type OcppCharger = Charger & Pick<Wallbox, 'identify' | 'connectedId'> & { port: number };

/** OCPP 1.6J central system for one charger. `port` is the one actually bound (for port 0). */
export async function startOcppCharger(options: OcppOptions): Promise<OcppCharger> {
  const wallbox = new Wallbox(options);
  const server = new RPCServer({ protocols: [PROTOCOL], strictMode: true, callTimeoutMs: CALL_TIMEOUT_MS });
  server.auth((accept, reject, handshake) => {
    if (handshake.protocols.has(PROTOCOL) && wallbox.accepts(handshake.identity)) return accept();
    console.warn('ocpp: rejected a connection (unknown station id or protocol)');
    reject(401, 'Unauthorized');
  });
  server.on('client', (peer: Peer) => wallbox.attach(peer));
  server.on('error', (error) => console.error('ocpp: server error', error));
  const http = await listen(server, options.port);
  return {
    identify: (station) => wallbox.identify(station),
    connectedId: () => wallbox.connectedId(),
    port: (http.address() as AddressInfo).port,
    state: () => wallbox.state(),
    setCurrent: (amps) => wallbox.setCurrent(amps),
    close: async () => {
      await server.close({});
      http.closeAllConnections();
      await new Promise((resolve) => http.close(resolve));
    },
  };
}
