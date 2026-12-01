import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { catchUp } from '../../src/conversations/catchup.js';
import { ingestMessage } from '../../src/conversations/ingest.js';
import { linkCustomer } from '../../src/backoffice/link.js';
import type { InboundMessage } from '../../src/messaging/port.js';
import { createWaha } from '../../src/messaging/waha/client.js';
import { runMigrations } from '../../src/platform/migrate.js';
import { freshPool } from '../helpers.js';
import { startStub, type Stub } from '../stub.js';

let pool: pg.Pool;
let names: { saved: string | null; profile: string | null } | Error;
let lookups: number;
let n = 0;
const messaging = {
  downloadMedia: async () => {},
  contactName: async () => {
    lookups++;
    if (names instanceof Error) throw names;
    return names;
  },
};
const msg = (over: Partial<InboundMessage> = {}): InboundMessage => ({
  id: `w${++n}`, chatKind: 'direct', contact: { phone: '111', lid: null }, sender: 'contact', text: 'hola', quotedId: null,
  sentAt: new Date(), media: null, ...over,
});
const ingest = (m = msg()) => ingestMessage({ pool, messaging }, m);
const row = async () => (await pool.query('SELECT name, name_source FROM customers WHERE phone = $1', ['111'])).rows[0];
const age = (h: number) => pool.query(`UPDATE customers SET name_checked_at = now() - make_interval(hours => $1)`, [h]);

beforeAll(async () => {
  pool = await freshPool();
  await runMigrations(pool);
});
afterAll(() => pool.end());
beforeEach(async () => {
  await pool.query('TRUNCATE messages, customers, team_contacts RESTART IDENTITY CASCADE');
  names = { saved: null, profile: null };
  lookups = 0;
});

describe('nombre del contacto (S9)', () => {
  it('el nombre agendado gana sobre el de perfil', async () => {
    names = { saved: 'Ana Agenda', profile: 'ana p' };
    await ingest();
    expect(await row()).toEqual({ name: 'Ana Agenda', name_source: 'saved' });
  });

  it('sin agendada, usa el de perfil', async () => {
    names = { saved: null, profile: 'ana p' };
    await ingest();
    expect(await row()).toEqual({ name: 'ana p', name_source: 'profile' });
  });

  it('el agendado pisa a uno de PampaServers; PampaServers no pisa a uno de WhatsApp', async () => {
    await ingest();
    await pool.query("UPDATE customers SET name = 'Bo', name_source = 'backoffice'");
    names = { saved: 'Ana Agenda', profile: null };
    await age(25);
    await ingest();
    expect(await row()).toEqual({ name: 'Ana Agenda', name_source: 'saved' });
    const id = (await pool.query('SELECT id FROM customers')).rows[0].id;
    const bo = { findCustomerByPhone: async () => ({ kind: 'one' as const, customer: { id: 'x', name: 'Pampa Ana' } as never, activeGroups: [] }) };
    await linkCustomer(pool, id, bo);
    expect(await row()).toEqual({ name: 'Ana Agenda', name_source: 'saved' });
  });

  it('PampaServers se usa cuando no hay nombre de WhatsApp', async () => {
    await ingest();
    const id = (await pool.query('SELECT id FROM customers')).rows[0].id;
    const bo = { findCustomerByPhone: async () => ({ kind: 'one' as const, customer: { id: 'x', name: 'Pampa Ana' } as never, activeGroups: [] }) };
    expect(await linkCustomer(pool, id, bo)).toBe('linked');
    expect(await row()).toEqual({ name: 'Pampa Ana', name_source: 'backoffice' });
  });

  it('si la consulta falla se guarda el mensaje y se conserva el nombre', async () => {
    names = { saved: 'Ana Agenda', profile: null };
    await ingest();
    await age(25);
    names = new Error('WAHA caído');
    expect(await ingest()).toBe('stored');
    expect(await row()).toEqual({ name: 'Ana Agenda', name_source: 'saved' });
  });

  it('no consulta de nuevo dentro de 24 h y sí después', async () => {
    names = { saved: 'Ana', profile: null };
    await ingest();
    await ingest();
    expect(lookups).toBe(1);
    names = { saved: 'Ana Nueva', profile: null };
    await age(23);
    await ingest();
    expect(lookups).toBe(1);
    await age(25);
    await ingest();
    expect(lookups).toBe(2);
    expect((await row()).name).toBe('Ana Nueva');
  });

  it('la puesta al día también lo completa', async () => {
    names = { saved: 'Ana Agenda', profile: null };
    await catchUp({
      pool,
      messaging: {
        ...messaging,
        listRecentChats: async () => [{ id: 'c1', kind: 'direct', contact: { phone: '111', lid: null } }],
        chatMessages: async () => [msg()],
      },
    });
    expect((await row()).name).toBe('Ana Agenda');
  });
});

describe('WAHA contactName', () => {
  let stub: Stub;
  const waha = () => createWaha({ url: stub.url, apiKey: 'k', session: 'sess' });
  const serve = async (body: object, status = 200) => (stub = await startStub(() => [status, body]));

  it('pide /api/contacts y mapea name→agendado, pushname→perfil', async () => {
    await serve({ id: '111@c.us', name: 'Ana Agenda', pushname: 'ana p', isMyContact: true });
    expect(await waha().contactName({ phone: '111', lid: null })).toEqual({ saved: 'Ana Agenda', profile: 'ana p' });
    expect(stub.hits[0]!.url).toBe('/api/contacts?contactId=111%40c.us&session=sess');
    await stub.close();
  });

  it('si no está en la agenda (isMyContact false) name no cuenta como agendado', async () => {
    await serve({ name: 'ana p', pushname: 'ana p', isMyContact: false });
    expect(await waha().contactName({ phone: '111', lid: null })).toEqual({ saved: null, profile: 'ana p' });
    await stub.close();
  });

  it('sin teléfono no consulta; con error HTTP lanza', async () => {
    await serve({}, 500);
    expect(await waha().contactName({ phone: null, lid: 'x@lid' })).toEqual({ saved: null, profile: null });
    expect(stub.hits).toHaveLength(0);
    await expect(waha().contactName({ phone: '111', lid: null })).rejects.toThrow();
    await stub.close();
  });
});
