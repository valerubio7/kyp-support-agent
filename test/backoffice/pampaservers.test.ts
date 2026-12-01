import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { createPampaServers } from '../../src/backoffice/pampaservers/client.js';
import { linkCustomer } from '../../src/backoffice/link.js';
import { BackofficeError, type Backoffice } from '../../src/backoffice/port.js';
import { runMigrations } from '../../src/platform/migrate.js';
import { startStub, type Stub } from '../stub.js';
import { freshPool } from '../helpers.js';

// Fixtures: ejemplos JSON de docs/pampaservers/api.md.
const grupo = {
  id: '68b...', short_id: 1024, status: 'open', dispatch_status: 'pending_payment', dispatch_status_label: 'Pendiente de pago',
  payment_status: 'parcial', minimum_ars: 50000, minimum_reached: true,
  totals: { total_ars: 78500, paid_ars: 30000, missing_to_minimum_ars: 0, missing_to_pay_ars: 48500, ticket_count: 3 },
  ready_at: null, dispatched_at: null,
};
const cliente = { id: '67a...', cuit: '20123456789', external_id: 'CLI001', razon_social: 'Supermercado La Esquina S.R.L.', telefono: '3434802909', phones: ['5493434802909'], tiktok_users: ['laesquina_oficial'], pickup_in_store: false };
const one = { ok: true, found: true, cliente, grupos_activos: [grupo], grupos_activos_count: 1 };
const many = { ok: true, found: true, items: [cliente, { ...cliente, id: '67b...' }], count: 2 };
const none = { ok: true, found: false, items: [], count: 0 };
const pedido = {
  id: 'ped1...', type: 'pedido',
  payload: { payment_status: 'parcial', amount_due_ars: 18560, amount_paid_ars: 15000, items: [{ n: 1 }], discounts: [],
    totals: { subtotal: 20000, discount_grand: 1440, total: 18560 }, payments: [{ method: 'saldo_a_favor', amount_ars: 15000 }] },
};
const ficha = {
  ok: true,
  cliente: { id: '67a...', razon_social: 'X', tiktok_users: [], pickup_persons: [] },
  cuenta_corriente: { saldo: -15000, credito_a_favor: 15000, debe: 0, pendiente_cobrar: 15000, total_pagado: 30000, currency: 'ARS',
    movimientos: [{ id: 'm1...', type: 'invoice', status: 'pending', amount: 15000, ticket_id: 'ped1...' }] },
  pedidos: [{ id: 'ped1...', payload: { payment_status: 'pendiente_pago' } }], pedidos_count: 1,
  grupos: [{ id: 'grp1...', status: 'open' }], grupos_count: 1,
  refundable_credits: [], refundable_total_ars: 0,
  pickup_persons: [{ id: 'p1...', name: 'Juan Pérez', is_default: true }],
  history: [{ id: 'h1...', changes: [] }],
};
const company = {
  ok: true,
  company: { trade_name: 'PampaTrade' },
  bank_accounts: [{ name: 'Banco Nación', type: 'bank', entity_name: 'Banco de la Nación Argentina', holder_name: 'PampaTrade S.A.', holder_tax_id: '30-71234567-8', cbu: '0110012345678901234567', alias: 'pampa.trade.nacion', account_number: '12345678-9', currencies: ['ARS'], whatsapp_enabled: true }],
  minimum_purchase: { amount: 50000, currency: 'ARS' },
  policies: [{ category: 'Ropa', text: 'Los cambios se aceptan dentro de los 15 días...' }],
};

let stub: Stub;
let routes: Record<string, [number, object | string]> = {};
const client = (over: { timeoutMs?: number; url?: string } = {}) =>
  createPampaServers({ url: over.url ?? stub.url, apiKey: 'k3y', timeoutMs: over.timeoutMs });

beforeAll(async () => {
  stub = await startStub((req) => routes[req.url!.split('?')[0]!] ?? [404, { ok: false, error: 'not_found' }]);
});
afterAll(() => stub.close());
beforeEach(() => { routes = {}; stub.hits.length = 0; });

describe('pampaservers adapter', () => {
  it('searches by phone: one match → customer + active groups, X-API-Key and digits-only phone', async () => {
    routes['/api/clientes/search/phone'] = [200, one];
    const r = await client().findCustomerByPhone('5493434802909@c.us');
    expect(r?.kind).toBe('one');
    if (r?.kind !== 'one') throw new Error();
    expect(r.customer).toMatchObject({ id: '67a...', name: 'Supermercado La Esquina S.R.L.', phone: '3434802909', phones: ['5493434802909'], taxId: '20123456789', externalId: 'CLI001' });
    expect(r.activeGroups).toHaveLength(1);
    expect(r.activeGroups[0]).toMatchObject({ id: '68b...', shortId: 1024, dispatchStatus: 'pending_payment', paymentStatus: 'parcial', minimumReached: true, totals: { totalArs: 78500, paidArs: 30000, missingToPayArs: 48500, ticketCount: 3 } });
    expect(stub.hits).toEqual([{ url: '/api/clientes/search/phone?q=5493434802909', apiKey: 'k3y' }]);
  });

  it('completes a 10-digit local number with 549', async () => {
    routes['/api/clientes/search/phone'] = [200, one];
    await client().findCustomerByPhone('3434802909');
    expect(stub.hits[0]!.url).toBe('/api/clientes/search/phone?q=5493434802909');
  });

  it('0 matches → null; many → candidates', async () => {
    routes['/api/clientes/search/phone'] = [200, none];
    expect(await client().findCustomerByPhone('5493434802909')).toBeNull();
    routes['/api/clientes/search/phone'] = [200, many];
    const r = await client().findCustomerByPhone('5493434802909');
    expect(r?.kind).toBe('many');
    expect(r?.kind === 'many' && r.candidates.map((c) => c.id)).toEqual(['67a...', '67b...']);
  });

  it('rejects @lid without calling the backoffice', async () => {
    const err = await client().findCustomerByPhone('68260267573249@lid').catch((e) => e);
    expect(err).toBeInstanceOf(BackofficeError);
    expect(err.code).toBe('invalid_input');
    expect(stub.hits).toHaveLength(0);
  });

  it('customerProfile maps the ficha', async () => {
    routes['/api/clientes/67a.../ficha'] = [200, ficha];
    const p = await client().customerProfile('67a...');
    expect(p.account).toMatchObject({ balance: -15000, creditAvailable: 15000, owed: 0, pendingToCollect: 15000, totalPaid: 30000, currency: 'ARS' });
    expect(p.account.movements[0]).toMatchObject({ id: 'm1...', type: 'invoice', status: 'pending', amount: 15000, orderId: 'ped1...' });
    expect(p.orders[0]).toMatchObject({ id: 'ped1...', paymentStatus: 'pendiente_pago' });
    expect(p.groups).toMatchObject([{ id: 'grp1...', status: 'open' }]);
    expect(p.refundableCredits).toEqual([]);
    expect(p.pickupPersons).toEqual([{ id: 'p1...', name: 'Juan Pérez', isDefault: true }]);
    expect(stub.hits).toEqual([{ url: '/api/clientes/67a.../ficha', apiKey: 'k3y' }]);
  });

  it('group maps detail with orders', async () => {
    routes['/api/grupos/grp1'] = [200, { ok: true, grupo: { id: 'grp1', status: 'open', minimum_ars: 50000, totals: { total_ars: 38560, paid_ars: 15000, missing_to_minimum_ars: 11440 }, tickets: [pedido] } }];
    const g = await client().group('grp1');
    expect(g).toMatchObject({ id: 'grp1', status: 'open', minimumArs: 50000, totals: { totalArs: 38560, paidArs: 15000, missingToMinimumArs: 11440, missingToPayArs: null } });
    expect(g.orders[0]!.id).toBe('ped1...');
    expect(stub.hits[0]).toEqual({ url: '/api/grupos/grp1', apiKey: 'k3y' });
  });

  it('order maps payments and totals', async () => {
    routes['/api/pedidos/ped1'] = [200, { ok: true, pedido }];
    const o = await client().order('ped1');
    expect(o).toMatchObject({ id: 'ped1...', paymentStatus: 'parcial', amountDueArs: 18560, amountPaidArs: 15000, totals: { subtotal: 20000, discount_grand: 1440, total: 18560 }, payments: [{ method: 'saldo_a_favor', amountArs: 15000 }] });
    expect(stub.hits[0]).toEqual({ url: '/api/pedidos/ped1', apiKey: 'k3y' });
  });

  it('companyInfo maps accounts, minimum and policies', async () => {
    routes['/api/company-info'] = [200, company];
    const c = await client().companyInfo();
    expect(c.bankAccounts[0]).toMatchObject({ alias: 'pampa.trade.nacion', holderName: 'PampaTrade S.A.', cbu: '0110012345678901234567', whatsappEnabled: true, currencies: ['ARS'] });
    expect(c.minimumPurchase).toEqual({ amount: 50000, currency: 'ARS' });
    expect(c.policies[0]).toEqual({ category: 'Ropa', text: 'Los cambios se aceptan dentro de los 15 días...' });
    expect(stub.hits[0]).toEqual({ url: '/api/company-info', apiKey: 'k3y' });
  });

  it('agentStatus maps manual/automatico', async () => {
    routes['/api/agent/status'] = [200, { ok: true, status: 'manual', reason: 'open_ticket', ticket_type: 'reclamo' }];
    expect(await client().agentStatus('+5492604320023@c.us')).toMatchObject({ status: 'manual', reason: 'open_ticket' });
    expect(stub.hits[0]).toEqual({ url: '/api/agent/status?phone=5492604320023', apiKey: 'k3y' });
    routes['/api/agent/status'] = [200, { ok: true, status: 'automatico' }];
    expect(await client().agentStatus('5492604320023')).toMatchObject({ status: 'automatic', reason: null });
  });

  it('searchProducts maps the api-list example (simple and variant products) with a read-only GET', async () => {
    routes['/api/products/api-list'] = [200, { ok: true, total: 2, count: 2, items: [
      { id: '67a', code: 'PRD-0001', name: 'Maní tostado 25kg', price: 18500, is_available: true, has_variants: false, variants: [], stock_total: 40, stock_reserved: 5, stock_available: 35 },
      { id: '67b', name: 'Remera lisa', has_variants: true, stock_total: 60, stock_reserved: 8, stock_available: 52, variants: [
        { id: 'v1', sku: 'REM-L-NEG', size_name: 'L', color_name: 'Negro', prices: [{ list_id: 'l1', list_name: 'Mayorista', price: 5200 }], stock: 20, reserved: 3, available: 17 },
      ] },
    ] }];
    const r = await client().searchProducts('remera lisa');
    expect(r).toEqual([
      { id: '67a', code: 'PRD-0001', name: 'Maní tostado 25kg', price: 18500, hasVariants: false, availableStock: 35, variants: [] },
      { id: '67b', code: null, name: 'Remera lisa', price: null, hasVariants: true, availableStock: 52, variants: [
        { id: 'v1', sku: 'REM-L-NEG', size: 'L', color: 'Negro', availableStock: 17, prices: [{ listName: 'Mayorista', price: 5200 }] },
      ] },
    ]);
    expect(stub.hits[0]).toEqual({ url: '/api/products/api-list?q=remera%20lisa&limit=20', apiKey: 'k3y' });
  });

  it('searchProducts: empty query is invalid_input without a request; 401 is unauthorized', async () => {
    await expect(client().searchProducts('  ')).rejects.toMatchObject({ code: 'invalid_input' });
    expect(stub.hits).toHaveLength(0);
    routes['/api/products/api-list'] = [401, { ok: false, error: 'unauthorized' }];
    await expect(client().searchProducts('x')).rejects.toMatchObject({ code: 'unauthorized' });
  });

  it('never calls POST /api/messages/check, whatever the port method', async () => {
    routes['/api/clientes/search/phone'] = [200, one];
    routes['/api/clientes/c1/ficha'] = [200, ficha];
    routes['/api/grupos/g1'] = [200, { ok: true, grupo: { id: 'g1', tickets: [] } }];
    routes['/api/pedidos/p1'] = [200, { ok: true, pedido }];
    routes['/api/company-info'] = [200, company];
    routes['/api/agent/status'] = [200, { ok: true, status: 'automatico' }];
    const b: Backoffice = client();
    await b.findCustomerByPhone('5493434802909');
    await b.customerProfile('c1');
    await b.group('g1');
    await b.order('p1');
    await b.companyInfo();
    await b.agentStatus('5493434802909');
    expect(stub.hits).toHaveLength(6);
    expect(stub.hits.some((h) => h.url.includes('messages/check'))).toBe(false);
  });

  it('src/backoffice never mentions messages/check', () => {
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
    const files = walk(join(import.meta.dir, '../../src/backoffice'));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(readFileSync(f, 'utf8')).not.toContain('messages/check');
  });
});

describe('error mapping', () => {
  const fail = (p: Promise<unknown>) => p.then(() => { throw new Error('should fail'); }, (e) => e as BackofficeError);

  it('500 → http_error', async () => {
    routes['/api/company-info'] = [500, 'boom'];
    const e = await fail(client().companyInfo());
    expect(e).toBeInstanceOf(BackofficeError);
    expect([e.code, e.status]).toEqual(['http_error', 500]);
  });

  it('ok:false 404 not_found → not_found', async () => {
    routes['/api/pedidos/x'] = [404, { ok: false, error: 'not_found' }];
    const e = await fail(client().order('x'));
    expect([e.code, e.status]).toEqual(['not_found', 404]);
  });

  it('401 → unauthorized; 200 with ok:false → typed error', async () => {
    routes['/api/company-info'] = [401, { ok: false, error: 'unauthorized' }];
    expect((await fail(client().companyInfo())).code).toBe('unauthorized');
    routes['/api/company-info'] = [200, { ok: false, error: 'algo' }];
    expect((await fail(client().companyInfo())).code).toBe('http_error');
  });

  it('non-JSON body and missing payload → bad_response', async () => {
    routes['/api/company-info'] = [200, 'no json'];
    expect((await fail(client().companyInfo())).code).toBe('bad_response');
    routes['/api/pedidos/x'] = [200, { ok: true }];
    expect((await fail(client().order('x'))).code).toBe('bad_response');
  });

  it('unreachable → network', async () => {
    const dead = await startStub(() => [200, {}]);
    const url = dead.url;
    await dead.close();
    expect((await fail(client({ url }).companyInfo())).code).toBe('network');
  });

  it('timeout → timeout', async () => {
    const slow = await startStub(() => [200, {}]);
    // el stub responde al instante: se usa un servidor que nunca contesta
    const { createServer } = await import('node:http');
    const hang = createServer(() => {});
    await new Promise<void>((r) => hang.listen(0, '127.0.0.1', r));
    const port = (hang.address() as { port: number }).port;
    const e = await fail(client({ url: `http://127.0.0.1:${port}`, timeoutMs: 50 }).companyInfo());
    hang.closeAllConnections();
    await new Promise((r) => hang.close(r));
    await slow.close();
    expect(e.code).toBe('timeout');
  });
});

describe('linkCustomer', () => {
  let pool: pg.Pool;
  let cid: number;
  beforeAll(async () => {
    pool = await freshPool();
    await runMigrations(pool);
  });
  afterAll(() => pool.end());
  beforeEach(async () => {
    await pool.query('DELETE FROM customers');
    cid = (await pool.query('INSERT INTO customers (phone) VALUES ($1) RETURNING id', ['5493434802909'])).rows[0].id;
  });
  const bo = (r: Awaited<ReturnType<Backoffice['findCustomerByPhone']>>) => ({ findCustomerByPhone: async () => r });
  const stored = async () => (await pool.query('SELECT backoffice_id FROM customers WHERE id = $1', [cid])).rows[0].backoffice_id;
  const summary = (id: string) => ({ id, name: null, phone: null, phones: [], taxId: null, externalId: null, tiktokUsers: [], pickupInStore: null, raw: {} });

  it('stores backoffice_id on exactly one match', async () => {
    expect(await linkCustomer(pool, cid, bo({ kind: 'one', customer: summary('67a...'), activeGroups: [] }))).toBe('linked');
    expect(await stored()).toBe('67a...');
  });

  it('leaves it null on 0 or many matches', async () => {
    expect(await linkCustomer(pool, cid, bo(null))).toBe('not_found');
    expect(await linkCustomer(pool, cid, bo({ kind: 'many', candidates: [summary('a'), summary('b')] }))).toBe('ambiguous');
    expect(await stored()).toBeNull();
  });

  it('skips customers without phone (lid only) and propagates BackofficeError without writing', async () => {
    const lid = (await pool.query("INSERT INTO customers (whatsapp_lid) VALUES ('1@lid') RETURNING id")).rows[0].id;
    let called = false;
    expect(await linkCustomer(pool, lid, { findCustomerByPhone: async () => { called = true; return null; } })).toBe('no_phone');
    expect(called).toBe(false);
    const err = await linkCustomer(pool, cid, { findCustomerByPhone: async () => { throw new BackofficeError('timeout', 'x'); } }).catch((e) => e);
    expect(err).toBeInstanceOf(BackofficeError);
    expect(await stored()).toBeNull();
  });
});
