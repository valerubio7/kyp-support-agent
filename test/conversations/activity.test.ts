import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { catchUp } from '../../src/conversations/catchup.js';
import type { ConversationDeps } from '../../src/conversations/deps.js';
import { ingestMessage } from '../../src/conversations/ingest.js';
import type { InboundMessage, MessagingPort } from '../../src/messaging/port.js';
import { runMigrations } from '../../src/platform/migrate.js';
import { freshPool } from '../helpers.js';

let pool: pg.Pool;
let dir: string;
let events: string[];
let calls: [number, string][];
const messaging: MessagingPort = {
  downloadMedia: async (_ref, dest) => void (await writeFile(dest, 'audio')),
  listRecentChats: async () => [{ id: 'c1', kind: 'direct', contact: { phone: '111', lid: null } }],
  chatMessages: async () => [m('catch1'), m('catch2', { sender: 'own_phone' })],
  resolveLid: async (lid: string) => ({ lid, pn: null }),
} as never;
const transcriber = {
  transcribe: async () => {
    events.push('transcribe');
    return 'hola';
  },
};
const deps = (over: Partial<ConversationDeps> = {}): ConversationDeps => ({
  pool,
  messaging,
  mediaDir: dir,
  transcriber,
  onCustomerActivity: async (id, origin) => void (events.push('activity'), calls.push([id, origin])),
  ...over,
});
const m = (id: string, over: Partial<InboundMessage> = {}): InboundMessage => ({
  id,
  chatKind: 'direct',
  contact: { phone: '111', lid: null },
  sender: 'contact',
  text: 'hola',
  quotedId: null,
  sentAt: new Date(Date.now() - 60_000), // reciente: solo lo reciente dispara al agente
  media: null,
  ...over,
});

beforeAll(async () => {
  pool = await freshPool();
  await runMigrations(pool);
});
afterAll(() => pool.end());
beforeEach(async () => {
  await pool.query('TRUNCATE messages, customers, team_contacts RESTART IDENTITY CASCADE');
  dir = await mkdtemp(join(tmpdir(), 'kyp-act-'));
  events = [];
  calls = [];
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('actividad de la clienta (S4)', () => {
  it('mensaje nuevo de la clienta → callback con su id y origen customer', async () => {
    expect(await ingestMessage(deps(), m('a'))).toBe('stored');
    expect(calls).toEqual([[1, 'customer']]);
  });

  it('mensaje desde el celular (own_phone) → callback con origen phone', async () => {
    await ingestMessage(deps(), m('a', { sender: 'own_phone' }));
    expect(calls).toEqual([[1, 'phone']]);
  });

  it('contacto del equipo, panel, grupo y duplicado no disparan el callback', async () => {
    await pool.query(`INSERT INTO team_contacts (name, phone) VALUES ('Ana', '222')`);
    await ingestMessage(deps(), m('t', { contact: { phone: '222', lid: null } }));
    await ingestMessage(deps(), m('p', { sender: 'api' }));
    await ingestMessage(deps(), m('g', { chatKind: 'group' }));
    expect(calls).toEqual([]);
    await ingestMessage(deps(), m('a'));
    expect(await ingestMessage(deps(), m('a'))).toBe('duplicate');
    expect(calls).toEqual([[1, 'customer']]);
  });

  it('audio: el callback llega después de intentar la transcripción (con éxito o con error)', async () => {
    const audio = { mimetype: 'audio/ogg', filename: null, ref: 'r', announced: true };
    await ingestMessage(deps(), m('au', { media: audio }));
    expect(events).toEqual(['transcribe', 'activity']);
    expect((await pool.query('SELECT transcript FROM messages')).rows[0].transcript).toBe('hola');

    events = [];
    const failing = { transcribe: async () => (events.push('transcribe'), Promise.reject(new Error('Groq caído'))) };
    await ingestMessage(deps({ transcriber: failing }), m('au2', { media: audio }));
    expect(events).toEqual(['transcribe', 'activity']);
    expect((await pool.query(`SELECT transcript_error FROM messages WHERE whatsapp_id = 'au2'`)).rows[0].transcript_error).toBe('Groq caído');
  });

  it('un callback que falla se loguea y no rompe la ingesta', async () => {
    const logged: unknown[][] = [];
    const orig = console.error;
    console.error = (...a) => void logged.push(a);
    try {
      const r = await ingestMessage(deps({ onCustomerActivity: async () => { throw new Error('cola caída'); } }), m('a'));
      expect(r).toBe('stored');
    } finally {
      console.error = orig;
    }
    expect(JSON.stringify(logged)).toContain('cola caída');
    expect((await pool.query('SELECT 1 FROM messages')).rowCount).toBe(1);
  });

  it('sin callback la ingesta funciona igual', async () => {
    expect(await ingestMessage(deps({ onCustomerActivity: undefined }), m('a'))).toBe('stored');
  });

  it('la puesta al día también cuenta: mensajes nuevos disparan, ya guardados no', async () => {
    const run = () => catchUp({ pool, messaging, mediaDir: dir, transcriber, onCustomerActivity: deps().onCustomerActivity, log: () => {} });
    await run();
    expect(calls.sort()).toEqual([[1, 'customer'], [1, 'phone']]);
    calls = [];
    await run();
    expect(calls).toEqual([]);
  });
});

describe('antigüedad de la actividad (S4)', () => {
  it('un mensaje de hace más de 24 h se guarda pero no dispara al agente (p. ej. historial de la puesta al día)', async () => {
    const old = new Date(Date.now() - 25 * 3600_000);
    expect(await ingestMessage(deps(), m('viejo', { sentAt: old }))).toBe('stored');
    expect(calls).toEqual([]);
  });

  it('uno de hace menos de 24 h sí dispara', async () => {
    await ingestMessage(deps(), m('reciente', { sentAt: new Date(Date.now() - 23 * 3600_000) }));
    expect(calls).toEqual([[1, 'customer']]);
  });
});

describe('corte de inicio del agente (agent_since)', () => {
  const since = (d: Date) => pool.query(`INSERT INTO app_settings (key, value) VALUES ('agent_since', $1) ON CONFLICT (key) DO UPDATE SET value = $1`, [d.toISOString()]);

  it('un mensaje anterior al corte se guarda pero no dispara al agente', async () => {
    await since(new Date());
    expect(await ingestMessage(deps(), m('antes'))).toBe('stored');
    expect(calls).toEqual([]);
    expect((await pool.query('SELECT 1 FROM messages')).rowCount).toBe(1);
  });

  it('uno posterior al corte dispara', async () => {
    await since(new Date(Date.now() - 3600_000));
    await ingestMessage(deps(), m('despues'));
    expect(calls).toEqual([[1, 'customer']]);
  });

  it('sin clave rige solo la regla de 24 h', async () => {
    await ingestMessage(deps(), m('viejo', { sentAt: new Date(Date.now() - 25 * 3600_000) }));
    await ingestMessage(deps(), m('nuevo'));
    expect(calls).toEqual([[1, 'customer']]);
  });

  it('corte más viejo que 24 h no rehabilita mensajes de hace más de 24 h', async () => {
    await since(new Date(Date.now() - 72 * 3600_000));
    await ingestMessage(deps(), m('viejo', { sentAt: new Date(Date.now() - 25 * 3600_000) }));
    expect(calls).toEqual([]);
  });
});
