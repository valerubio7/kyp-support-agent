import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { catchUp } from '../src/catchup.js';
import { runMigrations } from '../src/migrate.js';
import { createWaha } from '../src/waha.js';
import { freshPool } from './helpers.js';
import { startStub, type Stub } from './stub.js';

let pool: pg.Pool;
let stub: Stub;
let dir: string;
let failChats = false;
const BROKEN = '549999@c.us';
const BYTES = Buffer.from('img');
const m = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  timestamp: 1700000000,
  from: '5493434802909@c.us',
  to: '5490000000000@c.us',
  fromMe: false,
  body: id,
  hasMedia: false,
  ...over,
});
const chats = [{ id: '5493434802909@c.us' }, { id: '120363@g.us' }, { id: 'status@broadcast' }];
const messages: Record<string, object[]> = {
  '5493434802909@c.us': [
    m('false_5493434802909@c.us_A'),
    m('true_5493434802909@c.us_B', { from: '5490000000000@c.us', to: '5493434802909@c.us', fromMe: true }),
    m('false_5493434802909@c.us_C', { hasMedia: true, media: { url: '', mimetype: 'image/jpeg' } }),
  ],
  '120363@g.us': [m('g1', { from: '120363@g.us' })],
};

const run = (log = (..._a: unknown[]) => {}) =>
  catchUp({ pool, waha: createWaha({ url: stub.url, apiKey: 'secret' }), mediaDir: dir, session: 'sess', log });
const count = async () => Number((await pool.query('SELECT count(*) FROM mensajes')).rows[0].count);

beforeAll(async () => {
  pool = await freshPool();
  await runMigrations(pool);
});
afterAll(() => pool.end());
beforeEach(async () => {
  await pool.query('TRUNCATE mensajes, clientas, contactos_equipo RESTART IDENTITY CASCADE');
  dir = await mkdtemp(join(tmpdir(), 'kyp-catchup-'));
  failChats = false;
  stub = await startStub((req) => {
    const u = new URL(req.url!, 'http://x');
    if (u.pathname === '/media') return [200, BYTES];
    if (failChats) return [500, 'boom'];
    if (u.pathname === '/api/sess/chats') return [200, chats];
    const mm = u.pathname.match(/^\/api\/sess\/chats\/([^/]+)\/messages$/);
    if (mm && decodeURIComponent(mm[1]!) === BROKEN) return [500, 'boom'];
    if (mm) return [200, messages[decodeURIComponent(mm[1]!)] ?? []];
    return [404, {}];
  });
  messages['5493434802909@c.us']![2] = m('false_5493434802909@c.us_C', {
    hasMedia: true,
    media: { url: `${stub.url}/media`, mimetype: 'image/jpeg' },
  });
});
afterEach(async () => {
  await stub.close();
  await rm(dir, { recursive: true, force: true });
});

describe('puesta al día (S6)', () => {
  it('ingesta los mensajes de los chats individuales, con origen y media; pide limit y X-Api-Key', async () => {
    await run();
    const rows = (await pool.query('SELECT wa_id, origen, direccion, media_path FROM mensajes ORDER BY wa_id')).rows;
    expect(rows.map((r) => [r.wa_id, r.origen])).toEqual([
      ['false_5493434802909@c.us_A', 'clienta'],
      ['false_5493434802909@c.us_C', 'clienta'],
      ['true_5493434802909@c.us_B', 'celular'],
    ]);
    expect(rows[1].media_path).toBeTruthy();
    expect((await pool.query('SELECT count(*) FROM clientas')).rows[0].count).toBe('1');
    expect(stub.hits.every((h) => h.apiKey === 'secret')).toBe(true);
    expect(stub.hits.map((h) => h.url)).toContain(
      '/api/sess/chats/5493434802909%40c.us/messages?limit=50&downloadMedia=true',
    );
  });

  it('correrla dos veces no agrega nada ni descarga de nuevo', async () => {
    await run();
    const hits = stub.hits.filter((h) => h.url === '/media').length;
    await run();
    expect(await count()).toBe(3);
    expect(stub.hits.filter((h) => h.url === '/media')).toHaveLength(hits);
  });

  it('no pide los mensajes de grupos ni de estados', async () => {
    await run();
    expect(await count()).toBe(3);
    expect(stub.hits.some((h) => /g\.us|broadcast/.test(h.url))).toBe(false);
  });

  it('WAHA responde error → resuelve, loguea y no guarda nada', async () => {
    failChats = true;
    const logs: unknown[][] = [];
    await expect(run((...a) => logs.push(a))).resolves.toBeUndefined();
    expect(logs).toHaveLength(1);
    expect(String(logs[0]![0])).toMatch(/puesta al día/i);
    expect(await count()).toBe(0);
  });

  it('WAHA caído → resuelve y loguea', async () => {
    await stub.close();
    const logs: unknown[][] = [];
    await expect(run((...a) => logs.push(a))).resolves.toBeUndefined();
    expect(logs).toHaveLength(1);
    stub = await startStub(() => [200, {}]);
  });
});

describe('puesta al día — aislamiento por chat (S6)', () => {
  it('un chat que falla no frena a los demás', async () => {
    chats.unshift({ id: BROKEN });
    try {
      const logs: unknown[][] = [];
      await run((...a) => logs.push(a));
      expect(await count()).toBe(3);
      expect(logs.some((l) => String(l.join(' ')).includes(BROKEN))).toBe(true);
    } finally {
      chats.shift();
    }
  });
});
