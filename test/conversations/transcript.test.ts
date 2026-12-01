import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHmac } from 'node:crypto';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { runMigrations } from '../../src/platform/migrate.js';
import { ingestMessage } from '../../src/conversations/ingest.js';
import { wahaWebhook } from '../../src/messaging/waha/webhook.js';
import { buildServer } from '../../src/platform/http.js';
import { createWaha } from '../../src/messaging/waha/client.js';
import { createGroq } from '../../src/transcription/groq/client.js';
import { freshPool } from '../helpers.js';
import { startStub, type Stub } from '../stub.js';

const BYTES = Buffer.from('OggS-fake-audio');
let pool: pg.Pool;
let dir: string;
let waha: Stub;
let groq: { url: string; reqs: { auth?: string; body: string }[]; status: number; close: () => Promise<void> };

const startGroq = async () => {
  const g = { url: '', reqs: [] as { auth?: string; body: string }[], status: 200, close: async () => {} };
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      g.reqs.push({ auth: req.headers.authorization, body: Buffer.concat(chunks).toString('latin1') });
      res.writeHead(g.status).end(g.status === 200 ? JSON.stringify({ text: ' hola, quiero pagar ' }) : 'boom');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  g.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  g.close = () => new Promise((r) => { server.close(() => r()); server.closeAllConnections(); });
  return g;
};

const post = (payload: object) => {
  const raw = JSON.stringify({ event: 'message.any', session: 'default', payload });
  const w = createWaha({ url: waha.url, apiKey: 'secret', session: 'default' });
  const deps = { pool, messaging: w, mediaDir: dir, transcriber: createGroq({ apiKey: 'gk', baseUrl: groq.url }) };
  return buildServer({
    pool,
    routes: [wahaWebhook({ hmacKey: 'k', resolveLid: w.resolveLid, onMessage: (m) => ingestMessage(deps, m) })],
  }).inject({
    method: 'POST',
    url: '/webhooks/waha',
    headers: { 'content-type': 'application/json', 'x-webhook-hmac': createHmac('sha512', 'k').update(raw).digest('hex') },
    payload: raw,
  });
};
const msg = (mimetype = 'audio/ogg; codecs=opus', over: Record<string, unknown> = {}) => ({
  id: 'false_5493434802909@c.us_A1',
  timestamp: 1700000000,
  from: '5493434802909@c.us',
  to: '5490000000000@c.us',
  fromMe: false,
  body: '',
  hasMedia: true,
  media: { url: `${waha.url}/api/files/default/a.oga`, mimetype, filename: null },
  ...over,
});
const rows = async () => (await pool.query('SELECT * FROM messages ORDER BY id')).rows;

beforeAll(async () => {
  pool = await freshPool();
  await runMigrations(pool);
});
afterAll(() => pool.end());
beforeEach(async () => {
  await pool.query('TRUNCATE messages, customers, team_contacts RESTART IDENTITY CASCADE');
  dir = await mkdtemp(join(tmpdir(), 'kyp-tr-'));
  waha = await startStub(() => [200, BYTES]);
  groq = await startGroq();
});
afterEach(async () => {
  await waha.close();
  await groq.close();
  await rm(dir, { recursive: true, force: true });
});

describe('transcripción (S1)', () => {
  it('audio guardado → transcript (recortado) y Groq recibe clave, modelo, idioma y archivo', async () => {
    const res = await post(msg());
    expect(res.statusCode).toBe(200);
    const [row] = await rows();
    expect(row.transcript).toBe('hola, quiero pagar');
    expect(row.transcript_error).toBeNull();
    expect(groq.reqs).toHaveLength(1);
    const { auth, body } = groq.reqs[0]!;
    expect(auth).toBe('Bearer gk');
    expect(body).toContain('whisper-large-v3-turbo');
    expect(body).toContain('name="language"');
    expect(body).toMatch(/name="language"\r\n\r\nes\r\n/);
    expect(body).toMatch(/name="response_format"\r\n\r\njson\r\n/);
    expect(body).toContain('name="file"');
    expect(body).toContain('OggS-fake-audio');
  });

  it('Groq responde error → transcript_error en español, mensaje conservado, 200', async () => {
    groq.status = 500;
    const res = await post(msg());
    expect(res.statusCode).toBe(200);
    const all = await rows();
    expect(all).toHaveLength(1);
    expect(all[0].transcript).toBeNull();
    expect(all[0].transcript_error).toMatch(/transcripci[oó]n.*500/i);
    expect(all[0].media_path).not.toBeNull();
  });

  it('Groq caído (red) → transcript_error y 200', async () => {
    await groq.close();
    const res = await post(msg());
    expect(res.statusCode).toBe(200);
    expect((await rows())[0].transcript_error).toBeTruthy();
    groq = await startGroq();
  });

  it('media que no es audio no llama a Groq', async () => {
    await post(msg('image/jpeg'));
    expect(groq.reqs).toHaveLength(0);
    const [row] = await rows();
    expect([row.transcript, row.transcript_error]).toEqual([null, null]);
  });

  it('entrega duplicada no transcribe dos veces (con éxito ni con error)', async () => {
    await post(msg());
    await post(msg());
    expect(groq.reqs).toHaveLength(1);
    await pool.query('TRUNCATE messages, customers RESTART IDENTITY CASCADE');
    groq.reqs.length = 0;
    groq.status = 500;
    await post(msg());
    groq.status = 200;
    await post(msg());
    expect(groq.reqs).toHaveLength(1);
    expect((await rows())[0].transcript).toBeNull();
  });

  it('audio cuya media no se bajó no se transcribe', async () => {
    await waha.close();
    const res = await post(msg());
    expect(res.statusCode).toBe(200);
    expect(groq.reqs).toHaveLength(0);
    const [row] = await rows();
    expect(row.media_error).toBeTruthy();
    expect([row.transcript, row.transcript_error]).toEqual([null, null]);
    waha = await startStub(() => [200, BYTES]);
  });

  it('audio con media pendiente que se baja en una entrega posterior se transcribe', async () => {
    await post(msg('audio/ogg', { hasMedia: true, media: { url: null, mimetype: 'audio/ogg' } }));
    expect(groq.reqs).toHaveLength(0);
    await post(msg());
    expect(groq.reqs).toHaveLength(1);
    expect((await rows())[0].transcript).toBe('hola, quiero pagar');
  });
});
