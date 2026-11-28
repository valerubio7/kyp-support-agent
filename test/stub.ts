import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface Hit { url: string; apiKey?: string }
export interface Stub { url: string; hits: Hit[]; close: () => Promise<void> }

/** Servidor HTTP local que hace de WAHA: `handler` devuelve [status, body] (objeto → JSON, Buffer → crudo). */
export async function startStub(
  handler: (req: IncomingMessage) => [number, object | Buffer | string],
): Promise<Stub> {
  const hits: Hit[] = [];
  const server: Server = createServer((req, res) => {
    hits.push({ url: req.url!, apiKey: req.headers['x-api-key'] as string | undefined });
    const [status, body] = handler(req);
    const raw = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    res.writeHead(status).end(raw);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    hits,
    close: () => new Promise((r) => server.close(() => r())),
  };
}
