import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { catchUp, catchUpWithRetry } from '../../src/conversations/catchup.js';
import { runMigrations } from '../../src/platform/migrate.js';
import { createWaha } from '../../src/messaging/waha/client.js';
import { freshPool } from '../helpers.js';
import { startStub, type Stub } from '../stub.js';

let pool: pg.Pool;
let stub: Stub;
let dir: string;
let failChats = false;
const chatQueries: URLSearchParams[] = [];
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
  catchUp({ pool, messaging: createWaha({ url: stub.url, apiKey: 'secret', session: 'sess' }), mediaDir: dir, log });
const count = async () => Number((await pool.query('SELECT count(*) FROM messages')).rows[0].count);

beforeAll(async () => {
  pool = await freshPool();
  await runMigrations(pool);
});
afterAll(() => pool.end());
beforeEach(async () => {
  await pool.query('TRUNCATE messages, customers, team_contacts RESTART IDENTITY CASCADE');
  dir = await mkdtemp(join(tmpdir(), 'kyp-catchup-'));
  failChats = false;
  stub = await startStub((req) => {
    const u = new URL(req.url!, 'http://x');
    if (u.pathname === '/media') return [200, BYTES];
    if (failChats) return [500, 'boom'];
    if (u.pathname === '/api/sess/chats') {
      chatQueries.push(u.searchParams);
      return [200, chats];
    }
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
  it('ingesta los mensajes de los chats individuales, con origin y media; pide limit y X-Api-Key', async () => {
    await run();
    const rows = (await pool.query('SELECT whatsapp_id, origin, direction, media_path FROM messages ORDER BY whatsapp_id')).rows;
    expect(rows.map((r) => [r.whatsapp_id, r.origin])).toEqual([
      ['false_5493434802909@c.us_A', 'customer'],
      ['false_5493434802909@c.us_C', 'customer'],
      ['true_5493434802909@c.us_B', 'phone'],
    ]);
    expect(rows[1].media_path).toBeTruthy();
    expect((await pool.query('SELECT count(*) FROM customers')).rows[0].count).toBe('1');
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
    await expect(run((...a) => logs.push(a))).resolves.toBe(false);
    expect(logs).toHaveLength(1);
    expect(String(logs[0]![0])).toMatch(/puesta al día/i);
    expect(await count()).toBe(0);
  });

  it('WAHA caído → resuelve y loguea', async () => {
    await stub.close();
    const logs: unknown[][] = [];
    await expect(run((...a) => logs.push(a))).resolves.toBe(false);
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

describe('puesta al día liviana (S7)', () => {
  const T = 1700000000;
  const msgUrls = () => stub.hits.map((h) => h.url).filter((u) => u.includes('/messages'));
  const only = (id: string, msgs: object[]) => {
    const saved = [chats.slice(), messages[id]];
    chats.splice(0, chats.length, { id });
    messages[id] = msgs;
    return () => { chats.splice(0, chats.length, ...(saved[0] as { id: string }[])); messages[id] = saved[1] as object[]; };
  };

  it('chat con mensajes guardados pide solo los posteriores al último, con margen de 60 s', async () => {
    await run();
    stub.hits.length = 0;
    await run();
    expect(msgUrls()).toEqual(['/api/sess/chats/5493434802909%40c.us/messages?limit=50&filter.timestamp.gte=1699999940&downloadMedia=true']);
    expect(await count()).toBe(3);
  });

  it('@lid (whatsapp_lid) y contacto del equipo también se mapean a sus mensajes guardados', async () => {
    const lid = '9876@lid';
    await pool.query("INSERT INTO customers (whatsapp_lid) VALUES ($1)", [lid]);
    await pool.query("INSERT INTO team_contacts (name, phone) VALUES ('Eq', '5491100000000')");
    await pool.query(
      `INSERT INTO messages (whatsapp_id, customer_id, direction, origin, kind, sent_at)
       VALUES ('l1', (SELECT id FROM customers WHERE whatsapp_lid = $1), 'inbound', 'customer', 'text', to_timestamp($2))`,
      [lid, T + 500],
    );
    await pool.query(
      `INSERT INTO messages (whatsapp_id, team_contact_id, direction, origin, kind, sent_at)
       VALUES ('e1', (SELECT id FROM team_contacts LIMIT 1), 'inbound', 'team', 'text', to_timestamp($1))`,
      [T + 900],
    );
    const restore = only(lid, []);
    chats.push({ id: '5491100000000@c.us' }, { id: '5492222222222@c.us' });
    try {
      await run();
    } finally {
      restore();
    }
    const urls = msgUrls();
    expect(urls.some((u) => u.includes('9876%40lid') && u.includes(`filter.timestamp.gte=${T + 440}&`))).toBe(true);
    expect(urls.some((u) => u.includes('5491100000000') && u.includes(`filter.timestamp.gte=${T + 840}&`))).toBe(true);
    // sin nada guardado: pedido completo, sin filtro
    expect(urls).toContain('/api/sess/chats/5492222222222%40c.us/messages?limit=50&downloadMedia=true');
  });

  it('media pendiente más vieja que el último mensaje baja el corte para poder recuperarla', async () => {
    await pool.query("INSERT INTO customers (phone) VALUES ('5493434802909')");
    const ins = (id: string, ts: number, mt: string | null) =>
      pool.query(
        `INSERT INTO messages (whatsapp_id, customer_id, direction, origin, kind, media_mimetype, sent_at)
         VALUES ($1, 1, 'inbound', 'customer', 'image', $3, to_timestamp($2))`,
        [id, ts, mt],
      );
    await ins('false_5493434802909@c.us_C', T, 'image/jpeg');
    await ins('late', T + 1000, null);
    await run();
    expect(msgUrls()[0]).toContain(`filter.timestamp.gte=${T - 60}&`);
    const row = (await pool.query("SELECT media_path FROM messages WHERE whatsapp_id = 'false_5493434802909@c.us_C'")).rows[0];
    expect(row.media_path).toBeTruthy();
  });
});

describe('puesta al día — pedido de chats a WAHA (S6)', () => {
  it('ordena por un campo que WAHA acepta (conversationTimestamp, más reciente primero)', async () => {
    chatQueries.length = 0;
    await run();
    expect(chatQueries).toHaveLength(1);
    expect(chatQueries[0]!.get('sortBy')).toBe('conversationTimestamp');
    expect(chatQueries[0]!.get('sortOrder')).toBe('desc');
  });
});

describe('puesta al día — ids de chat como objeto (motor WEBJS) (S6)', () => {
  it('usa id._serialized cuando WAHA devuelve el id del chat como objeto', async () => {
    const original = chats.splice(0, chats.length);
    chats.push({ id: { server: 'c.us', user: '5493434802909', _serialized: '5493434802909@c.us' } } as never);
    try {
      await run();
      expect(await count()).toBe(3);
    } finally {
      chats.splice(0, chats.length, ...original);
    }
  });
});

describe('puesta al día con reintentos', () => {
  const flaky = (failures: number) => {
    const waha = createWaha({ url: stub.url, apiKey: 'secret', session: 'sess' });
    let calls = 0;
    return {
      port: { ...waha, listRecentChats: async (n: number) => (++calls <= failures ? Promise.reject(new Error('422 sincronizando')) : waha.listRecentChats(n)) },
      calls: () => calls,
    };
  };
  const retry = (port: ReturnType<typeof flaky>['port'], logs: string[], maxAttempts = 10) =>
    catchUpWithRetry({ pool, messaging: port, mediaDir: dir, log: (...a) => logs.push(a.join(' ')) }, { maxAttempts, delayMs: 0, sleep: async () => {} });

  it('reintenta mientras falle el listado; al lograrlo ingesta una sola vez', async () => {
    const f = flaky(3);
    await retry(f.port, []);
    expect(f.calls()).toBe(4);
    expect(await count()).toBe(3);
  });

  it('si siempre falla, se rinde tras maxAttempts, lo loguea y no lanza', async () => {
    const f = flaky(99);
    const logs: string[] = [];
    await retry(f.port, logs, 4);
    expect(f.calls()).toBe(4);
    expect(await count()).toBe(0);
    expect(logs.some((l) => /renunci|rinde|abandon/i.test(l))).toBe(true);
  });
});
