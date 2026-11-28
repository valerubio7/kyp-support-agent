import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHmac } from 'node:crypto';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../src/migrate.js';
import { buildServer } from '../src/server.js';
import { createWaha } from '../src/waha.js';
import { freshPool } from './helpers.js';
import { startStub, type Stub } from './stub.js';

const KEY = 'k';
const BYTES = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x10, 0x4a]);
let pool: pg.Pool;
let dir: string;
let wahaStub: Stub;
let foreign: Stub;
let status = 200;

const post = (payload: object) => {
  const raw = JSON.stringify({ event: 'message.any', session: 'default', payload });
  return buildServer({
    pool,
    hmacKey: KEY,
    mediaDir: dir,
    waha: createWaha({ url: wahaStub.url, apiKey: 'secret' }),
  }).inject({
    method: 'POST',
    url: '/webhooks/waha',
    headers: { 'content-type': 'application/json', 'x-webhook-hmac': createHmac('sha512', KEY).update(raw).digest('hex') },
    payload: raw,
  });
};
const media = (url: string, over: Record<string, unknown> = {}) => ({
  id: 'false_5493434802909@c.us_M1',
  timestamp: 1700000000,
  from: '5493434802909@c.us',
  to: '5490000000000@c.us',
  fromMe: false,
  body: '',
  hasMedia: true,
  media: { url, mimetype: 'image/jpeg', filename: null },
  ...over,
});
const rows = async () => (await pool.query('SELECT * FROM mensajes ORDER BY id')).rows;

beforeAll(async () => {
  pool = await freshPool();
  await runMigrations(pool);
  foreign = await startStub(() => [200, BYTES]);
});
afterAll(async () => {
  await foreign.close();
  await pool.end();
});
beforeEach(async () => {
  await pool.query('TRUNCATE mensajes, clientas, contactos_equipo RESTART IDENTITY CASCADE');
  dir = await mkdtemp(join(tmpdir(), 'kyp-media-'));
  status = 200;
  foreign.hits.length = 0;
  wahaStub = await startStub(() => [status, status === 200 ? BYTES : 'error']);
});
afterEach(async () => {
  await wahaStub.close();
  await rm(dir, { recursive: true, force: true });
});

describe('media (S5)', () => {
  it('descarga con X-Api-Key, guarda los bytes en MEDIA_DIR y media_path', async () => {
    const res = await post(media(`${wahaStub.url}/api/files/default/a.jpeg`));
    expect(res.statusCode).toBe(200);
    expect(wahaStub.hits).toEqual([{ url: '/api/files/default/a.jpeg', apiKey: 'secret' }]);
    const [row] = await rows();
    expect(row.media_error).toBeNull();
    expect(row.media_path.startsWith(dir)).toBe(true);
    expect(row.media_path).toMatch(/\.jpeg$/);
    expect(await readFile(row.media_path)).toEqual(BYTES);
    expect(await readdir(dir)).toHaveLength(1);
  });

  it('el id de WhatsApp nunca es un segmento de ruta (sin path traversal)', async () => {
    const res = await post(media(`${wahaStub.url}/f`, { id: 'false_../../etc/x@c.us_../Z', media: { url: `${wahaStub.url}/f`, mimetype: 'image/jpeg', filename: '../../evil.p/h p' } }));
    expect(res.statusCode).toBe(200);
    const [row] = await rows();
    expect(row.media_path.startsWith(dir + '/')).toBe(true);
    expect(row.media_path.slice(dir.length + 1)).toMatch(/^[A-Za-z0-9._-]+$/);
    expect(await readdir(dir)).toHaveLength(1);
  });

  it('WAHA responde no-2xx → mensaje guardado, media_error, 200', async () => {
    status = 404;
    const res = await post(media(`${wahaStub.url}/api/files/default/a.jpeg`));
    expect(res.statusCode).toBe(200);
    const [row] = await rows();
    expect(row.media_path).toBeNull();
    expect(row.media_error).toMatch(/404/);
    expect(await readdir(dir)).toHaveLength(0);
  });

  it('WAHA caído (red) → media_error y 200', async () => {
    await wahaStub.close();
    const res = await post(media(`${wahaStub.url}/x`));
    expect(res.statusCode).toBe(200);
    const [row] = await rows();
    expect(row.media_path).toBeNull();
    expect(row.media_error).toBeTruthy();
    wahaStub = await startStub(() => [200, BYTES]);
  });

  it('error al escribir (MEDIA_DIR inexistente) → media_error y 200', async () => {
    await rm(dir, { recursive: true, force: true });
    const res = await post(media(`${wahaStub.url}/x`));
    expect(res.statusCode).toBe(200);
    const [row] = await rows();
    expect(row.media_path).toBeNull();
    expect(row.media_error).toBeTruthy();
  });

  it('URL de otro origen → media_error y no se hace ninguna petición', async () => {
    const res = await post(media(`${foreign.url}/api/files/a.jpeg`));
    expect(res.statusCode).toBe(200);
    expect(foreign.hits).toHaveLength(0);
    expect(wahaStub.hits).toHaveLength(0);
    const [row] = await rows();
    expect(row.media_path).toBeNull();
    expect(row.media_error).toMatch(/origen/);
  });

  it('entrega duplicada no descarga dos veces', async () => {
    const p = media(`${wahaStub.url}/x`);
    await post(p);
    await post(p);
    expect(wahaStub.hits).toHaveLength(1);
    expect(await rows()).toHaveLength(1);
  });

  it('hasMedia sin media.url → se guarda sin descargar y sin error', async () => {
    const res = await post(media('', { media: null }));
    expect(res.statusCode).toBe(200);
    expect(wahaStub.hits).toHaveLength(0);
    const [row] = await rows();
    expect(row.media_path).toBeNull();
    expect(row.media_error).toBeNull();
  });
});
