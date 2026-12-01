import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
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
import { freshPool } from '../helpers.js';
import { startStub, type Stub } from '../stub.js';

const KEY = 'k';
const BYTES = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x10, 0x4a]);
let pool: pg.Pool;
let dir: string;
let wahaStub: Stub;
let foreign: Stub;
let status = 200;

interface Raw { url: string; hits: string[]; close: () => Promise<void> }
/** Servidor crudo (headers y cuerpo a mano) para redirects, cuerpos lentos o sin content-length. */
const startRaw = async (handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<Raw> => {
  const hits: string[] = [];
  const server = createServer((req, res) => {
    hits.push(req.url!);
    handler(req, res);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    hits,
    close: () => new Promise((r) => { server.close(() => r()); server.closeAllConnections(); }),
  };
};
let raws: Raw[] = [];
const raw_ = async (h: (req: IncomingMessage, res: ServerResponse) => void) => {
  const r = await startRaw(h);
  raws.push(r);
  return r;
};

const post = (payload: object, o: { waha?: { mediaMaxBytes?: number; mediaTimeoutMs?: number }; pool?: pg.Pool; url?: string; onDownload?: () => void } = {}) => {
  const raw = JSON.stringify({ event: 'message.any', session: 'default', payload });
  const waha = createWaha({ url: o.url ?? wahaStub.url, apiKey: 'secret', session: 'default', ...o.waha });
  // onDownload cuenta las descargas que pide saveMedia (lo que protege el lock), no las peticiones HTTP.
  const messaging = o.onDownload ? { ...waha, downloadMedia: (...a: Parameters<typeof waha.downloadMedia>) => (o.onDownload!(), waha.downloadMedia(...a)) } : waha;
  // Estos tests miden los pedidos de media: sin consulta de nombre (se prueba en contact-name.test.ts).
  const deps = { pool: o.pool ?? pool, messaging: { ...messaging, contactName: undefined }, mediaDir: dir };
  return buildServer({
    pool: deps.pool,
    routes: [wahaWebhook({ hmacKey: KEY, resolveLid: waha.resolveLid, onMessage: (m) => ingestMessage(deps, m) })],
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
const rows = async () => (await pool.query('SELECT * FROM messages ORDER BY id')).rows;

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
  await pool.query('TRUNCATE messages, customers, team_contacts RESTART IDENTITY CASCADE');
  dir = await mkdtemp(join(tmpdir(), 'kyp-media-'));
  status = 200;
  foreign.hits.length = 0;
  wahaStub = await startStub(() => [status, status === 200 ? BYTES : 'error']);
});
afterEach(async () => {
  await wahaStub.close();
  await Promise.all(raws.map((r) => r.close()));
  raws = [];
  await rm(dir, { recursive: true, force: true });
});

describe('media (S5)', () => {
  it('descarga con X-Api-Key, guarda los bytes en MEDIA_DIR y media_path', async () => {
    const res = await post(media(`${wahaStub.url}/api/files/default/a.jpeg`));
    expect(res.statusCode).toBe(200);
    // Bun a veces repite un pedido lento (ver L10 de v0.2): se comprueba qué se pidió, no cuántas veces llegó.
    expect([...new Set(wahaStub.hits.map((h) => JSON.stringify(h)))]).toEqual([JSON.stringify({ url: '/api/files/default/a.jpeg', apiKey: 'secret' })]);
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

  it('hasMedia sin media.url → se guarda sin descargar, marcado como sin URL (no queda pendiente)', async () => {
    const res = await post(media('', { media: null }));
    expect(res.statusCode).toBe(200);
    expect(wahaStub.hits).toHaveLength(0);
    const [row] = await rows();
    expect(row.media_path).toBeNull();
    expect(row.media_error).toBe('no llegó la URL de la media');
  });

  it('sin URL primero y con URL después (reintento o puesta al día) → se descarga', async () => {
    await post(media('', { media: null }));
    expect((await post(media(`${wahaStub.url}/api/files/default/a.jpeg`))).statusCode).toBe(200);
    expect(wahaStub.hits).toHaveLength(1);
    const [row] = await rows();
    expect(row.media_path).not.toBeNull();
    expect(row.media_error).toBeNull();
  });
});

const U = (r: { url: string }) => `${r.url}/f.jpeg`;
const expectFailed = async (re: RegExp) => {
  const [row] = await rows();
  expect(row.media_path).toBeNull();
  expect(row.media_error).toMatch(re);
  expect(await readdir(dir)).toHaveLength(0);
};

describe('media acotada (S7)', () => {
  it('pasa del tope sin content-length → corta, borra el parcial, media_error, 200', async () => {
    const srv = await raw_((_req, res) => {
      res.writeHead(200);
      const t = setInterval(() => res.write(Buffer.alloc(1024)), 5);
      res.on('close', () => clearInterval(t));
    });
    const res = await post(media(U(srv)), { waha: { mediaMaxBytes: 4096 }, url: srv.url });
    expect(res.statusCode).toBe(200);
    await expectFailed(/MEDIA_MAX_BYTES/);
  });

  it('content-length mayor al tope → se rechaza sin escribir nada', async () => {
    const srv = await raw_((_req, res) => {
      res.writeHead(200, { 'content-length': '5000000' });
      res.write('x');
    });
    const res = await post(media(U(srv)), { waha: { mediaMaxBytes: 1000 }, url: srv.url });
    expect(res.statusCode).toBe(200);
    await expectFailed(/MEDIA_MAX_BYTES/);
  });

  it('un archivo justo en el tope se guarda', async () => {
    const res = await post(media(`${wahaStub.url}/x`), { waha: { mediaMaxBytes: BYTES.length } });
    expect(res.statusCode).toBe(200);
    const [row] = await rows();
    expect(await readFile(row.media_path)).toEqual(BYTES);
  });

  it('se cuelga a mitad del cuerpo → timeout, borra el parcial, media_error, 200', async () => {
    const srv = await raw_((_req, res) => { res.writeHead(200); res.write('parcial'); });
    const res = await post(media(U(srv)), { waha: { mediaTimeoutMs: 300 }, url: srv.url });
    expect(res.statusCode).toBe(200);
    await expectFailed(/tiempo/);
  });
});

describe('media recuperable (S7)', () => {
  const pending = (over = {}) => media('', { media: { url: null, mimetype: 'image/jpeg' }, ...over });

  it('duplicado con media pendiente reintenta la descarga y no crea otra fila', async () => {
    await post(pending());
    expect((await rows())[0].media_path).toBeNull();
    const res = await post(media(`${wahaStub.url}/x`));
    expect(res.statusCode).toBe(200);
    const all = await rows();
    expect(all).toHaveLength(1);
    expect(await readFile(all[0].media_path)).toEqual(BYTES);
    expect(all[0].media_error).toBeNull();
    expect(wahaStub.hits).toHaveLength(1);
  });

  it('con media_error ya fijado no reintenta; con media_path ya bajado tampoco', async () => {
    status = 404;
    await post(media(`${wahaStub.url}/x`));
    status = 200;
    await post(media(`${wahaStub.url}/x`));
    expect(wahaStub.hits).toHaveLength(1);
    expect((await rows())[0].media_path).toBeNull();
  });

  it('dos entregas simultáneas del mismo pendiente descargan una sola vez', async () => {
    await post(pending());
    const srv = await raw_((_req, res) => { setTimeout(() => res.writeHead(200).end(BYTES), 300); });
    const p = media(U(srv));
    // Se cuentan las llamadas a downloadMedia y no srv.hits: el fetch de Bun a veces repite por su cuenta una petición lenta (~1 de 150), sin que saveMedia lo pida.
    let downloads = 0;
    const o = { url: srv.url, onDownload: () => downloads++ };
    const out = await Promise.all([post(p, o), post(p, o)]);
    expect(out.map((r) => r.statusCode)).toEqual([200, 200]);
    expect(downloads).toBe(1);
    const [row] = await rows();
    expect(await readFile(row.media_path)).toEqual(BYTES);
    expect(await readdir(dir)).toHaveLength(1);
  });

  it('si falla el UPDATE de media_error responde 500 (WAHA reintenta) y el mensaje sigue recuperable', async () => {
    status = 404;
    // La escritura de media_error pasa por la conexión dedicada del pool: se la hace fallar ahí.
    const failing = (c: pg.PoolClient) =>
      new Proxy(c, {
        get: (t, k) =>
          k === 'query'
            ? (sql: unknown, ...a: unknown[]) =>
                typeof sql === 'string' && sql.includes('SET media_error')
                  ? Promise.reject(new Error('db caída'))
                  : (t.query as (...x: unknown[]) => unknown)(sql, ...a)
            : Reflect.get(t, k),
      });
    const flaky = new Proxy(pool, {
      get: (t, k) => {
        if (k === 'connect') return async () => failing(await t.connect());
        const v = Reflect.get(t, k);
        return typeof v === 'function' ? v.bind(t) : v; // bind: pool.query internamente llama this.connect
      },
    });
    const res = await post(media(`${wahaStub.url}/x`), { pool: flaky });
    expect(res.statusCode).toBe(500);
    const [row] = await rows();
    expect([row.media_path, row.media_error]).toEqual([null, null]);
    status = 200;
    expect((await post(media(`${wahaStub.url}/x`))).statusCode).toBe(200);
    expect((await rows())[0].media_path).toBeTruthy();
  });
});

describe('media — guarda de origen y de ruta (regresión)', () => {
  const forms: [string, (w: Raw, f: Stub) => string, boolean][] = [
    ['userinfo http://A@B/', (w, f) => `http://${new URL(w.url).host}@${new URL(f.url).host}/f`, false],
    ['//host sin esquema', (_w, f) => `//${new URL(f.url).host}/f`, false],
    ['otro puerto', (_w, f) => `${f.url}/f`, false],
    ['https', (w) => `https://${new URL(w.url).host}/f`, false],
    ['IPv4 mapeada [::ffff:127.0.0.1]', (w) => `http://[::ffff:127.0.0.1]:${new URL(w.url).port}/f`, false],
    ['302 a un stub ajeno', (_w, f) => `${f.url}/redirigido`, true],
  ];
  it.each(forms)('%s → media_error, el ajeno no recibe nada, media_path null', async (_n, build, viaRedirect) => {
    const w = await raw_((_req, res) => {
      if (viaRedirect) res.writeHead(302, { location: `${foreign.url}/robo` }).end();
      else res.writeHead(200).end(BYTES);
    });
    const target = viaRedirect ? `${w.url}/redirige` : build(w, foreign);
    const res = await post(media(target), { url: w.url });
    expect(res.statusCode).toBe(200);
    expect(foreign.hits).toHaveLength(0);
    expect(w.hits).toHaveLength(viaRedirect ? 1 : 0);
    await expectFailed(/./);
  });

  it.each(['../../victim', 'a/b/../../../passwd'])('id hostil %s cae directo en MEDIA_DIR y no toca el padre', async (id) => {
    const parent = await mkdtemp(join(tmpdir(), 'kyp-parent-'));
    const saved = dir;
    dir = join(parent, 'media');
    await mkdir(dir);
    await writeFile(join(parent, 'victim'), 'intacto');
    await writeFile(join(parent, 'passwd'), 'intacto');
    try {
      const res = await post(media(`${wahaStub.url}/x`, { id, media: { url: `${wahaStub.url}/x`, mimetype: 'image/jpeg', filename: `${id}.jpg` } }));
      expect(res.statusCode).toBe(200);
      const [row] = await rows();
      expect(join(row.media_path, '..')).toBe(dir);
      expect(await readdir(dir)).toHaveLength(1);
      expect((await readdir(parent)).sort()).toEqual(['media', 'passwd', 'victim']);
      expect(await readFile(join(parent, 'victim'), 'utf8')).toBe('intacto');
      expect(await readFile(join(parent, 'passwd'), 'utf8')).toBe('intacto');
    } finally {
      dir = saved;
      await rm(parent, { recursive: true, force: true });
    }
  });
});

describe('downloadMedia — timeout a mitad del cuerpo, determinista (S7, S8)', () => {
  it('cuerpo parcial y conexión colgada → rechaza por tiempo y no deja archivo', async () => {
    const srv = createServer((_q, r) => {
      r.writeHead(200, { 'content-type': 'image/jpeg' });
      r.write('parcial');
    }).listen(0);
    await new Promise((ok) => srv.once('listening', ok));
    const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    const d = await mkdtemp(join(tmpdir(), 'kyp-timeout-'));
    try {
      await expect(
        createWaha({ url, apiKey: 'k', session: 'default', mediaTimeoutMs: 300 }).downloadMedia(`${url}/f`, join(d, 'out.bin')),
      ).rejects.toThrow(/tiempo/);
      expect(await readdir(d)).toEqual([]);
    } finally {
      srv.closeAllConnections();
      srv.close();
      await rm(d, { recursive: true, force: true });
    }
  });
});

describe('downloadMedia — respuesta comprimida (S7, S8)', () => {
  it('gzip con content-length comprimido → descarga completa y válida', async () => {
    const { gzipSync } = await import('node:zlib');
    const body = Buffer.alloc(50_000, 'a');
    const gz = gzipSync(body);
    const srv = createServer((_q, r) => {
      r.writeHead(200, { 'content-type': 'image/jpeg', 'content-encoding': 'gzip', 'content-length': gz.length });
      r.end(gz);
    }).listen(0);
    await new Promise((ok) => srv.once('listening', ok));
    const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    const d = await mkdtemp(join(tmpdir(), 'kyp-gzip-'));
    try {
      await createWaha({ url, apiKey: 'k', session: 'default' }).downloadMedia(`${url}/f`, join(d, 'out.bin'));
      expect(await readFile(join(d, 'out.bin'))).toEqual(body);
    } finally {
      srv.close();
      await rm(d, { recursive: true, force: true });
    }
  });
});
