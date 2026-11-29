import { createHmac } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { runMigrations } from '../../src/platform/migrate.js';
import { ingestMessage } from '../../src/conversations/ingest.js';
import { buildServer } from '../../src/platform/http.js';
import { wahaWebhook } from '../../src/messaging/waha/webhook.js';
import { freshPool } from '../helpers.js';

const KEY = 'my-secret-key';
const sign = (raw: string, key = KEY) => createHmac('sha512', key).update(raw).digest('hex');
const VECTOR =
  '208f8a55dde9e05519e898b10b89bf0d0b3b0fdf11fdbf09b6b90476301b98d8097c462b2b17a6ce93b6b47a136cf2e78a33a63f6752c2c1631777076153fa89';

let pool: pg.Pool;
let lids: Record<string, string | null> = {};
const lidCalls: string[][] = [];
let lidFails = false;
const resolveLid = async (lid: string) => {
  lidCalls.push([lid]);
  if (lidFails) throw new Error('WAHA no responde');
  return { lid, pn: lids[lid] ?? null };
};
const app = () =>
  buildServer({
    pool,
    routes: [wahaWebhook({ hmacKey: KEY, resolveLid, onMessage: (m) => ingestMessage({ pool, messaging: { downloadMedia: async () => {} } }, m) })],
  });

const msg = (over: Record<string, unknown> = {}) => ({
  id: 'false_5493434802909@c.us_A1',
  timestamp: 1700000000,
  from: '5493434802909@c.us',
  to: '5490000000000@c.us',
  fromMe: false,
  body: 'hola',
  hasMedia: false,
  ...over,
});
const envelope = (payload: object, event = 'message.any') => JSON.stringify({ event, session: 'default', payload });

async function post(raw: string, headers: Record<string, string> = { 'x-webhook-hmac': sign(raw) }) {
  return app().inject({
    method: 'POST',
    url: '/webhooks/waha',
    headers: { 'content-type': 'application/json', ...headers },
    payload: raw,
  });
}
const count = async (t: string) => Number((await pool.query(`SELECT count(*) FROM ${t}`)).rows[0].count);
const messages = async () => (await pool.query('SELECT * FROM messages ORDER BY id')).rows;

beforeAll(async () => {
  pool = await freshPool();
  await runMigrations(pool);
});
afterAll(() => pool.end());
beforeEach(async () => {
  await pool.query('TRUNCATE messages, customers, team_contacts RESTART IDENTITY CASCADE');
  lids = {};
  lidCalls.length = 0;
  lidFails = false;
});

describe('POST /webhooks/waha — firma (S3)', () => {
  it('vector de la documentación de WAHA', () => {
    const raw = '{"event":"message","session":"default","engine":"WEBJS"}';
    expect(sign(raw)).toBe(VECTOR);
  });

  it('firma válida del vector → 200 (evento no procesado, nada guardado)', async () => {
    const raw = '{"event":"message","session":"default","engine":"WEBJS"}';
    const res = await post(raw, { 'x-webhook-hmac': VECTOR });
    expect(res.statusCode).toBe(200);
    expect(await count('messages')).toBe(0);
  });

  it('sin firma → 401 y nada guardado', async () => {
    const res = await post(envelope(msg()), {});
    expect(res.statusCode).toBe(401);
    expect(await count('messages')).toBe(0);
    expect(await count('customers')).toBe(0);
  });

  it('firma incorrecta (y de largo distinto) → 401 y nada guardado', async () => {
    for (const h of [sign(envelope(msg()), 'otra-clave'), 'abc', 'zz']) {
      const res = await post(envelope(msg()), { 'x-webhook-hmac': h });
      expect(res.statusCode).toBe(401);
    }
    expect(await count('messages')).toBe(0);
    expect(await count('customers')).toBe(0);
  });

  it('firma válida para otros bytes (JSON re-serializado) → 401', async () => {
    const raw = envelope(msg());
    const reserialized = JSON.stringify(JSON.parse(raw), null, 2);
    const res = await post(reserialized, { 'x-webhook-hmac': sign(raw) });
    expect(res.statusCode).toBe(401);
    expect(await count('messages')).toBe(0);
  });

  it('evento firmado distinto de message.any → 200 sin guardar', async () => {
    const res = await post(envelope(msg(), 'message'));
    expect(res.statusCode).toBe(200);
    expect(await count('messages')).toBe(0);
    expect(await count('customers')).toBe(0);
  });
});

describe('POST /webhooks/waha — clasificación (S4)', () => {
  it('chat de grupo @g.us → 200, descartado', async () => {
    const res = await post(envelope(msg({ from: '1203@g.us' })));
    expect(res.statusCode).toBe(200);
    expect(await count('messages')).toBe(0);
    expect(await count('customers')).toBe(0);
  });

  it('chat del sistema de WhatsApp (0@c.us) → 200, descartado, sin cliente', async () => {
    const res = await post(envelope(msg({ id: 'sys1', from: '0@c.us' })));
    expect(res.statusCode).toBe(200);
    expect(await count('messages')).toBe(0);
    expect(await count('customers')).toBe(0);
  });

  it('status@broadcast → 200, descartado', async () => {
    const res = await post(envelope(msg({ from: 'status@broadcast' })));
    expect(res.statusCode).toBe(200);
    expect(await count('messages')).toBe(0);
    expect(await count('customers')).toBe(0);
  });

  it('customer entrante: crea customer, origin customer, direction inbound, body, sent_at', async () => {
    const res = await post(envelope(msg()));
    expect(res.statusCode).toBe(200);
    const [c] = (await pool.query('SELECT * FROM customers')).rows;
    expect(c.phone).toBe('5493434802909');
    expect(c.whatsapp_lid).toBeNull();
    const [m] = await messages();
    expect(m).toMatchObject({
      whatsapp_id: 'false_5493434802909@c.us_A1', customer_id: c.id, team_contact_id: null,
      direction: 'inbound', origin: 'customer', kind: 'text', body: 'hola', quoted_whatsapp_id: null,
    });
    expect(m.sent_at.toISOString()).toBe('2023-11-14T22:13:20.000Z');
  });

  it('segundo mensaje de la misma customer reutiliza la fila', async () => {
    await post(envelope(msg()));
    await post(envelope(msg({ id: 'false_x_A2' })));
    expect(await count('customers')).toBe(1);
    expect(await count('messages')).toBe(2);
  });

  it('@lid resuelto a teléfono → customer con phone y whatsapp_lid; resuelve con el lid', async () => {
    lids['111@lid'] = '5493434802909@c.us';
    await post(envelope(msg({ from: '111@lid' })));
    const [c] = (await pool.query('SELECT * FROM customers')).rows;
    expect(c).toMatchObject({ phone: '5493434802909', whatsapp_lid: '111@lid' });
    expect(lidCalls).toEqual([['111@lid']]);
  });

  it('@lid cuyo teléfono ya tiene customer → la reutiliza y setea whatsapp_lid', async () => {
    await post(envelope(msg()));
    lids['111@lid'] = '5493434802909@c.us';
    await post(envelope(msg({ id: 'false_lid_1', from: '111@lid' })));
    const rows = (await pool.query('SELECT * FROM customers')).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ phone: '5493434802909', whatsapp_lid: '111@lid' });
    expect((await messages()).map((m) => m.customer_id)).toEqual([rows[0].id, rows[0].id]);
  });

  it('@lid con pn null → customer solo con whatsapp_lid', async () => {
    lids['222@lid'] = null;
    const res = await post(envelope(msg({ from: '222@lid' })));
    expect(res.statusCode).toBe(200);
    const [c] = (await pool.query('SELECT * FROM customers')).rows;
    expect(c).toMatchObject({ phone: null, whatsapp_lid: '222@lid' });
    expect(await count('messages')).toBe(1);
  });

  it('contacto del equipo → team_contact_id, origin team, sin customer', async () => {
    const { rows } = await pool.query(
      "INSERT INTO team_contacts (name, phone) VALUES ('Ana', '5493434802909') RETURNING id",
    );
    await post(envelope(msg()));
    expect(await count('customers')).toBe(0);
    const [m] = await messages();
    expect(m).toMatchObject({ team_contact_id: rows[0].id, customer_id: null, origin: 'team', direction: 'inbound' });
  });

  it('fromMe + source app → origin phone, outbound, chat = to', async () => {
    await post(envelope(msg({ fromMe: true, source: 'app', from: '5490000000000@c.us', to: '5491111111111@c.us' })));
    const [c] = (await pool.query('SELECT * FROM customers')).rows;
    expect(c.phone).toBe('5491111111111');
    expect(await messages()).toMatchObject([{ origin: 'phone', direction: 'outbound', customer_id: c.id }]);
  });

  it('fromMe + source api → origin panel', async () => {
    await post(envelope(msg({ fromMe: true, source: 'api', from: '5490000000000@c.us', to: '5491111111111@c.us' })));
    expect(await messages()).toMatchObject([{ origin: 'panel', direction: 'outbound' }]);
    expect(await count('customers')).toBe(1);
  });

  it('mismo payload.id dos veces → 200 y una sola fila', async () => {
    const raw = envelope(msg());
    expect((await post(raw)).statusCode).toBe(200);
    expect((await post(raw)).statusCode).toBe(200);
    expect(await count('messages')).toBe(1);
    expect(await count('customers')).toBe(1);
  });

  it('kind según mimetype y media_mimetype/filename guardados', async () => {
    const cases: [string | undefined, string][] = [
      ['image/jpeg', 'image'], ['audio/ogg; codecs=opus', 'audio'], ['application/pdf', 'document'],
      ['video/mp4', 'other'], [undefined, 'text'],
    ];
    for (const [i, [mimetype, kind]] of cases.entries()) {
      const media = mimetype ? { mimetype, filename: 'f.bin', url: 'http://x/f' } : undefined;
      await post(envelope(msg({ id: `t${i}`, hasMedia: !!media, media })));
      const r = (await pool.query('SELECT kind, media_mimetype, media_filename FROM messages WHERE whatsapp_id = $1', [`t${i}`])).rows[0];
      expect(r).toEqual({ kind, media_mimetype: mimetype ?? null, media_filename: mimetype ? 'f.bin' : null });
    }
  });

  it('mimetype sin hasMedia → kind y media_mimetype guardados, sin descarga ni media_error', async () => {
    const downloads: string[] = [];
    const app = buildServer({
      pool,
      routes: [
        wahaWebhook({
          hmacKey: KEY,
          resolveLid,
          onMessage: (m) => ingestMessage({ pool, messaging: { downloadMedia: async (ref) => void downloads.push(ref) } }, m),
        }),
      ],
    });
    const raw = envelope(msg({ id: 'nm1', hasMedia: false, media: { mimetype: 'image/jpeg', filename: 'f.jpg', url: 'http://x/f' } }));
    const res = await app.inject({
      method: 'POST', url: '/webhooks/waha',
      headers: { 'content-type': 'application/json', 'x-webhook-hmac': sign(raw) }, payload: raw,
    });
    expect(res.statusCode).toBe(200);
    expect(downloads).toEqual([]);
    expect(await messages()).toMatchObject([{ kind: 'image', media_mimetype: 'image/jpeg', media_filename: 'f.jpg', media_path: null, media_error: null }]);
  });

  it('hmacKey vacío → wahaWebhook lanza al construirse', () => {
    expect(() => wahaWebhook({ hmacKey: '', resolveLid, onMessage: async () => {} })).toThrow();
  });

  it('quoted_whatsapp_id sale de replyTo.id', async () => {
    await post(envelope(msg({ replyTo: { id: 'orig_1', body: 'x' } })));
    expect((await messages())[0].quoted_whatsapp_id).toBe('orig_1');
  });
});

describe('POST /webhooks/waha — entradas raras (S3)', () => {
  it('firma con caracteres de más al final → 401 y nada guardado', async () => {
    const raw = envelope(msg());
    for (const h of [sign(raw) + 'a', sign(raw) + 'zz', sign(raw).slice(0, 127)])
      expect((await post(raw, { 'x-webhook-hmac': h })).statusCode).toBe(401);
    expect(await count('messages')).toBe(0);
  });

  it('content-type text/plain firmado → 415 y nada guardado', async () => {
    const raw = envelope(msg());
    const res = await app().inject({
      method: 'POST',
      url: '/webhooks/waha',
      headers: { 'content-type': 'text/plain', 'x-webhook-hmac': sign(raw) },
      payload: raw,
    });
    expect(res.statusCode).toBe(415);
    expect(await count('messages')).toBe(0);
  });

  it('header de firma sin cuerpo → 401, no 500', async () => {
    const res = await app().inject({ method: 'POST', url: '/webhooks/waha', headers: { 'x-webhook-hmac': sign('') } });
    expect(res.statusCode).toBe(401);
    expect(await count('messages')).toBe(0);
  });

  it('message.any firmado sin from → 400 y nada guardado', async () => {
    const { from: _omit, ...sinFrom } = msg();
    const res = await post(envelope(sinFrom));
    expect(res.statusCode).toBe(400);
    expect(await count('messages')).toBe(0);
    expect(await count('customers')).toBe(0);
  });

  it('dos webhooks simultáneos de un customer nuevo → un customer y dos mensajes', async () => {
    const [a, b] = await Promise.all([post(envelope(msg({ id: 'm1' }))), post(envelope(msg({ id: 'm2' })))]);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    expect(await count('customers')).toBe(1);
    expect(await count('messages')).toBe(2);
  });
});

describe('POST /webhooks/waha — advertencias de la revisión (S3, S4)', () => {
  it('canales (@newsletter) y listas de difusión (@broadcast) → 200 sin guardar nada', async () => {
    for (const p of [
      msg({ id: 'n1', from: '120363000000000000@newsletter' }),
      msg({ id: 'b1', fromMe: true, source: 'app', to: '1700000000@broadcast' }),
    ])
      expect((await post(envelope(p))).statusCode).toBe(200);
    expect(await count('messages')).toBe(0);
    expect(await count('customers')).toBe(0);
  });

  it('cuerpo firmado que no es un objeto (null) → 400 y nada guardado', async () => {
    expect((await post('null')).statusCode).toBe(400);
    expect(await count('messages')).toBe(0);
  });

  it('@lid que resuelve a un teléfono de otra customer → va a la del teléfono, sin 500', async () => {
    await pool.query("INSERT INTO customers (whatsapp_lid) VALUES ('9@lid')");
    const b = (await pool.query("INSERT INTO customers (phone) VALUES ('549111') RETURNING id")).rows[0].id;
    lids['9@lid'] = '549111@c.us';
    expect((await post(envelope(msg({ id: 'l1', from: '9@lid' })))).statusCode).toBe(200);
    expect((await messages()).map((r) => Number(r.customer_id))).toEqual([Number(b)]);
    expect(await count('customers')).toBe(2);
  });

  it('WAHA falla al resolver un @lid → 500 (WAHA reintenta) y nada guardado', async () => {
    lidFails = true;
    expect((await post(envelope(msg({ id: 'l2', from: '8@lid' })))).statusCode).toBe(500);
    expect(await count('messages')).toBe(0);
    expect(await count('customers')).toBe(0);
  });
});
