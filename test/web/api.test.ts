import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import type { Backoffice } from '../../src/backoffice/port.js';
import type { Plan } from '../../src/cases/plan.js';
import { getOrOpenCase, savePlan, setCaseStatus } from '../../src/cases/repo.js';
import { buildServer } from '../../src/platform/http.js';
import { runMigrations } from '../../src/platform/migrate.js';
import { panelApi } from '../../src/web/api.js';
import { panelAuth } from '../../src/web/auth.js';
import { fakeBackoffice } from '../agent/fakes.js';
import { addMessage } from '../agent/seed.js';
import { freshPool } from '../helpers.js';

let pool: pg.Pool;
let dir: string;
let cookie: string;
let app: ReturnType<typeof buildServer>;
let backoffice: Backoffice;
const HOST = 'panel.example';

async function boot(bo: Backoffice, opts: { backofficeTimeoutMs?: number; ssePollMs?: number } = {}) {
  const auth = panelAuth({ passwordHash: await Bun.password.hash('pw', { algorithm: 'bcrypt', cost: 4 }), sessionSecret: 's'.repeat(40) });
  const server = buildServer({ pool, routes: [auth.plugin, panelApi({ pool, backoffice: bo, mediaDir: join(dir, 'media'), requireSession: auth.requireSession, requireSameOrigin: auth.requireSameOrigin, ...opts })] });
  const login = await server.inject({ method: 'POST', url: '/login', headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: 'password=pw' });
  cookie = String(login.headers['set-cookie']).split(';')[0]!;
  return server;
}

beforeAll(async () => {
  pool = await freshPool();
  await runMigrations(pool);
});
afterAll(() => pool.end());
beforeEach(async () => {
  await pool.query('TRUNCATE messages, customers, team_contacts RESTART IDENTITY CASCADE');
  dir = await mkdtemp(join(tmpdir(), 'kyp-api-'));
  await mkdir(join(dir, 'media'));
  backoffice = fakeBackoffice();
  app = await boot(backoffice);
});
afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const get = (url: string, headers: Record<string, string> = { cookie }) => app.inject({ method: 'GET', url, headers });
const post = (url: string, body: unknown, headers: Record<string, string> = { cookie, origin: `https://${HOST}`, host: HOST }) =>
  app.inject({ method: 'POST', url, headers: { 'content-type': 'application/json', ...headers }, payload: JSON.stringify(body) });

let phoneN = 0;
async function customer(name: string | null = 'Ana Pérez', phone = `54911${String(++phoneN).padStart(8, '0')}`) {
  return Number((await pool.query('INSERT INTO customers (name, phone) VALUES ($1,$2) RETURNING id', [name, phone])).rows[0].id);
}
const plan = (over: Partial<Plan> = {}): Plan => ({
  wants_now: 'Quiere confirmar su pago',
  panel_questions: [],
  steps: [
    { type: 'manual', action: 'register_payment', amount: 1000, account: 'MP' },
    { type: 'customer_message', text: 'Listo, ya cargué tu pago' },
    { type: 'wait', wait_for: 'customer', reason: 'espera comprobante del saldo' },
    { type: 'manual', action: 'dispatch', group_id: 'g1' },
  ],
  ...over,
});
async function seedCase(p: Plan = plan(), cid?: number) {
  const customerId = cid ?? (await customer());
  const k = await getOrOpenCase(pool, customerId);
  const saved = await savePlan(pool, k.id, p, null);
  return { customerId, caseId: Number(k.id), ...saved };
}
const stepIds = async (planId: string) => (await pool.query('SELECT id, position FROM steps WHERE plan_id=$1 ORDER BY position', [planId])).rows.map((r) => Number(r.id));
const age = (caseId: number, hours: number) => pool.query(`UPDATE cases SET updated_at = now() - $2 * interval '1 hour' WHERE id = $1`, [caseId, hours]);

describe('auth y mismo origen en todas las rutas', () => {
  it('sin sesión: 401 JSON en cada ruta, GET y POST', async () => {
    const { caseId } = await seedCase();
    for (const url of ['/api/inbox', '/api/history', `/api/cases/${caseId}`, '/api/media/1', '/api/events']) {
      const r = await get(url, {});
      expect(r.statusCode).toBe(401);
      expect(r.json()).toEqual({ ok: false, error: 'unauthorized' });
    }
    for (const url of ['approve', 'pending', 'answer']) {
      const r = await post(`/api/cases/${caseId}/${url}`, {}, { origin: `https://${HOST}`, host: HOST });
      expect(r.statusCode).toBe(401);
    }
  });

  it('POST con sesión pero de otro origen o sin origen: 403 y no cambia nada', async () => {
    const { caseId } = await seedCase();
    for (const headers of [{ cookie, origin: 'https://evil.example', host: HOST }, { cookie }]) {
      const r = await post(`/api/cases/${caseId}/pending`, { reason: 'x' }, headers);
      expect(r.statusCode).toBe(403);
    }
    expect((await get(`/api/cases/${caseId}`)).json().case.status).toBe('to_review');
  });
});

describe('GET /api/inbox (S2)', () => {
  it('orden: needs_answer, to_review más viejo primero, esperas vencidas (>24 h); resto en pestañas con conteos', async () => {
    const toReviewOld = await seedCase();
    const toReviewNew = await seedCase();
    const needs = await seedCase(plan({ steps: [{ type: 'panel_question', question: '¿Cuenta?', options: ['MP', 'Banco'] }] }));
    const overdue = await seedCase();
    const recentWait = await seedCase();
    const pend = await seedCase();
    const done = await seedCase();
    await setCaseStatus(pool, overdue.caseId, 'waiting_customer');
    await setCaseStatus(pool, recentWait.caseId, 'waiting_team');
    await setCaseStatus(pool, pend.caseId, 'pending', 'esperando a Lucía');
    await setCaseStatus(pool, done.caseId, 'resolved');
    await age(toReviewOld.caseId, 5);
    await age(toReviewNew.caseId, 1);
    await age(needs.caseId, 0.1);
    await age(overdue.caseId, 25);
    await age(recentWait.caseId, 23);
    const r = await get('/api/inbox');
    expect(r.statusCode).toBe(200);
    const b = r.json();
    expect(b.items.map((i: { case_id: number }) => i.case_id)).toEqual([needs.caseId, toReviewOld.caseId, toReviewNew.caseId, overdue.caseId]);
    expect(b.items.map((i: { status: string }) => i.status)).toEqual(['needs_answer', 'to_review', 'to_review', 'waiting_customer']);
    expect(b.counts).toEqual({ waiting: 1, pending: 1, resolved: 1 });
    const ids = async (tab: string) => (await get(`/api/inbox?tab=${tab}`)).json().items.map((i: { case_id: number }) => i.case_id);
    expect(await ids('waiting')).toEqual([recentWait.caseId]);
    expect(await ids('pending')).toEqual([pend.caseId]);
    expect(await ids('resolved')).toEqual([done.caseId]);
    expect((await get('/api/inbox?tab=otra')).statusCode).toBe(400);
  });

  it('cada fila: clienta con teléfono enmascarado, qué quiere ahora, estado, antigüedad y versión del plan', async () => {
    const cid = await customer('Ana Pérez', '5491155551234');
    const k = await seedCase(plan(), cid);
    await age(k.caseId, 2);
    const [item] = (await get('/api/inbox')).json().items;
    expect(item).toMatchObject({ case_id: k.caseId, customer_name: 'Ana Pérez', wants_now: 'Quiere confirmar su pago', status: 'to_review', plan_version: 1, plan_changed: false });
    expect(item.customer_phone).toBe('549*******234');
    expect(item.age_seconds).toBeGreaterThanOrEqual(7200);
    expect(item.age_seconds).toBeLessThan(7300);
  });

  it('plan_changed: solo cuando hay una versión más nueva que la última vista en el caso', async () => {
    const k = await seedCase();
    expect((await get('/api/inbox')).json().items[0].plan_changed).toBe(false);
    await get(`/api/cases/${k.caseId}`);
    expect((await get('/api/inbox')).json().items[0].plan_changed).toBe(false);
    await savePlan(pool, k.caseId, plan({ wants_now: 'Cambió de idea' }), null);
    const [item] = (await get('/api/inbox')).json().items;
    expect(item).toMatchObject({ plan_version: 2, plan_changed: true, wants_now: 'Cambió de idea' });
    await get(`/api/cases/${k.caseId}`);
    expect((await get('/api/inbox')).json().items[0].plan_changed).toBe(false);
  });
});

describe('GET /api/cases/:id (S3)', () => {
  it('hilo en orden con media_url, plan con tramo actual, preguntas del panel y ficha de PampaServers', async () => {
    const cid = await customer('Ana Pérez', '5491111');
    const img = await addMessage(pool, cid, { kind: 'image', body: 'comprobante', media_path: join(dir, 'media', 'a.jpg'), media_mimetype: 'image/jpeg' });
    const aud = await addMessage(pool, cid, { kind: 'audio', transcript: 'ya salió mi pedido?' });
    const out = await addMessage(pool, cid, { direction: 'outbound', origin: 'phone', body: 'ahora lo miro' });
    const k = await seedCase(
      plan({ steps: [{ type: 'panel_question', question: '¿Qué cuenta?', options: ['MP', 'Banco'] }, ...plan().steps] }),
      cid,
    );
    const r = await get(`/api/cases/${k.caseId}`);
    expect(r.statusCode).toBe(200);
    const b = r.json();
    expect(b.customer).toMatchObject({ name: 'Ana Pérez', phone: '5491111' });
    expect(b.case).toMatchObject({ id: k.caseId, status: 'needs_answer' });
    expect(b.thread.map((m: { id: number }) => m.id)).toEqual([img, aud, out].map(Number));
    expect(b.thread[0]).toMatchObject({ direction: 'inbound', origin: 'customer', kind: 'image', body: 'comprobante', media_url: `/api/media/${img}` });
    expect(b.thread[1]).toMatchObject({ kind: 'audio', transcript: 'ya salió mi pedido?', media_url: null });
    expect(b.thread[2]).toMatchObject({ direction: 'outbound', origin: 'phone' });
    expect(typeof b.thread[0].sent_at).toBe('string');
    expect(b.plan).toMatchObject({ version: 1, wants_now: 'Quiere confirmar su pago' });
    expect(b.plan.steps.map((s: { type: string; segment: number; in_current_segment: boolean; status: string }) => [s.type, s.segment, s.in_current_segment, s.status])).toEqual([
      ['panel_question', 0, true, 'proposed'],
      ['manual', 0, true, 'proposed'],
      ['customer_message', 0, true, 'proposed'],
      ['wait', 0, true, 'proposed'],
      ['manual', 1, false, 'proposed'],
    ]);
    expect(b.plan.steps[1]).toMatchObject({ action: 'register_payment', payload: { amount: 1000, account: 'MP' } });
    expect(b.panel_questions).toEqual([{ step_id: Number(b.plan.steps[0].id), question: '¿Qué cuenta?', options: ['MP', 'Banco'], answer: null }]);
    expect(b.backoffice).toMatchObject({ name: 'Ana Pérez', balance: -15000, active_groups: [] });
    expect(b.approval).toBeNull();
  });

  it('PampaServers caído o lento: backoffice null y 200', async () => {
    const k = await seedCase();
    await app.close();
    app = await boot(fakeBackoffice(true));
    const down = await get(`/api/cases/${k.caseId}`);
    expect(down.statusCode).toBe(200);
    expect(down.json().backoffice).toBeNull();
    await app.close();
    app = await boot({ ...fakeBackoffice(), findCustomerByPhone: () => new Promise(() => {}) }, { backofficeTimeoutMs: 50 });
    const slow = await get(`/api/cases/${k.caseId}`);
    expect(slow.statusCode).toBe(200);
    expect(slow.json().backoffice).toBeNull();
  });

  it('caso inexistente o id inválido: 404', async () => {
    expect((await get('/api/cases/999')).statusCode).toBe(404);
    expect((await get('/api/cases/abc')).statusCode).toBe(404);
  });
});

describe('GET /api/media/:messageId', () => {
  it('sirve el archivo con su mimetype', async () => {
    const cid = await customer();
    const path = join(dir, 'media', 'a.jpg');
    await writeFile(path, 'JPEGDATA');
    const id = await addMessage(pool, cid, { kind: 'image', media_path: path, media_mimetype: 'image/jpeg' });
    const r = await get(`/api/media/${id}`);
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('image/jpeg');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.body).toBe('JPEGDATA');
  });

  it('404: id inexistente, sin media, archivo ausente, fuera de MEDIA_DIR (../ o symlink)', async () => {
    const cid = await customer();
    await writeFile(join(dir, 'secreto.txt'), 'no');
    await symlink(join(dir, 'secreto.txt'), join(dir, 'media', 'link.txt'));
    const mk = (p: string | null) => addMessage(pool, cid, { kind: 'image', media_path: p, media_mimetype: 'image/jpeg' });
    expect((await get('/api/media/9999')).statusCode).toBe(404);
    for (const p of [null, join(dir, 'media', 'no-existe.jpg'), join(dir, 'secreto.txt'), join(dir, 'media', '..', 'secreto.txt'), join(dir, 'media', 'link.txt'), join(dir, 'media-otro', 'x')]) {
      const r = await get(`/api/media/${await mk(p)}`);
      expect(r.statusCode).toBe(404);
      expect(r.body).not.toBe('no');
    }
    expect((await get('/api/media/abc')).statusCode).toBe(404);
  });
});

describe('POST /api/cases/:id/approve (S4, reglas 5, 6 y 8)', () => {
  const approve = (caseId: number, body: unknown) => post(`/api/cases/${caseId}/approve`, body);

  it('aprueba el tramo actual (hasta la primera espera): registra, marca approved, no cambia el estado', async () => {
    const k = await seedCase();
    const r = await approve(k.caseId, { plan_version: 1 });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ ok: true, plan_version: 1, edited: false });
    const d = (await get(`/api/cases/${k.caseId}`)).json();
    expect(d.plan.steps.map((s: { status: string }) => s.status)).toEqual(['approved', 'approved', 'approved', 'proposed']);
    expect(d.case.status).toBe('to_review');
    expect(d.approval).toMatchObject({ plan_version: 1, edited: false });
    expect(d.approval.proposed).toHaveLength(3);
    expect(d.approval.approved).toEqual(d.approval.proposed);
    expect(Number((await pool.query('SELECT count(*) FROM approvals')).rows[0].count)).toBe(1);
  });

  it('plan desactualizado: 409 plan_changed y no registra nada', async () => {
    const k = await seedCase();
    await savePlan(pool, k.caseId, plan({ wants_now: 'otro' }), null);
    const r = await approve(k.caseId, { plan_version: 1 });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toMatchObject({ error: 'plan_changed' });
    expect(Number((await pool.query('SELECT count(*) FROM approvals')).rows[0].count)).toBe(0);
    expect((await pool.query(`SELECT count(*) FROM steps WHERE status = 'approved'`)).rows[0].count).toBe('0');
  });

  it('aprobar dos veces el mismo plan: 200 idempotente y una sola fila', async () => {
    const k = await seedCase();
    const first = await approve(k.caseId, { plan_version: 1 });
    const second = await approve(k.caseId, { plan_version: 1, edits: {} });
    expect(second.statusCode).toBe(200);
    expect(second.json()).toMatchObject({ ok: true, already_approved: true });
    expect(first.json().approved_at).toBe(second.json().approved_at);
    expect(Number((await pool.query('SELECT count(*) FROM approvals')).rows[0].count)).toBe(1);
  });

  it('simultáneas: una sola aprobación', async () => {
    const k = await seedCase();
    const rs = await Promise.all([1, 2, 3, 4].map(() => approve(k.caseId, { plan_version: 1 })));
    expect(rs.map((r) => r.statusCode)).toEqual([200, 200, 200, 200]);
    expect(Number((await pool.query('SELECT count(*) FROM approvals')).rows[0].count)).toBe(1);
  });

  it('con ediciones: guarda propuesto y aprobado, edited=true', async () => {
    const k = await seedCase();
    const ids = await stepIds(k.planId);
    const [pay, msg] = ids;
    const r = await approve(k.caseId, { plan_version: 1, edits: { [ids[0]!]: { amount: 1500 }, [ids[1]!]: { text: 'Listo, ya quedó cargado tu pago' } } });
    expect(r.statusCode).toBe(200);
    expect(r.json().edited).toBe(true);
    const a = (await get(`/api/cases/${k.caseId}`)).json().approval;
    expect(a.edited).toBe(true);
    expect(a.proposed[0]).toMatchObject({ id: pay, type: 'manual', action: 'register_payment', amount: 1000 });
    expect(a.approved[0]).toMatchObject({ id: pay, amount: 1500, account: 'MP' });
    expect(a.proposed[1]).toMatchObject({ id: msg, text: 'Listo, ya cargué tu pago' });
    expect(a.approved[1]).toMatchObject({ id: msg, text: 'Listo, ya quedó cargado tu pago' });
  });

  it('ediciones inválidas: 422 en español, sin registrar ni marcar nada', async () => {
    const k = await seedCase();
    const ids = await stepIds(k.planId);
    const bad: [string, Record<string, Record<string, unknown>>][] = [
      ['guía', { [ids[1]!]: { text: 'Te mando la guía de envío mañana' } }],
      ['monto', { [ids[0]!]: { amount: -5 } }],
      ['paso de otro tramo', { [ids[3]!]: { group_id: 'g2' } }],
      ['paso de la espera', { [ids[2]!]: { reason: 'otra' } }],
      ['cambiar el tipo', { [ids[0]!]: { action: 'dispatch' } }],
      ['campo en un mensaje', { [ids[1]!]: { to: 'x' } }],
      ['paso inexistente', { 99999: { text: 'x' } }],
    ];
    for (const [name, edits] of bad) {
      const r = await approve(k.caseId, { plan_version: 1, edits });
      expect([name, r.statusCode]).toEqual([name, 422]);
      expect(r.json().reasons.length).toBeGreaterThan(0);
      expect(r.json().message).toMatch(/[a-záéíóú]/i);
    }
    expect(Number((await pool.query('SELECT count(*) FROM approvals')).rows[0].count)).toBe(0);
    expect((await pool.query(`SELECT count(*) FROM steps WHERE status = 'approved'`)).rows[0].count).toBe('0');
    const g = await approve(k.caseId, { plan_version: 1, edits: { [ids[1]!]: { text: 'Te mando la guía de envío mañana' } } });
    expect(g.json().reasons.join(' ')).toContain('guía');
  });

  it('lista blanca por tipo de paso: claves ajenas (id, type, receipt_message_id...) dan 422 y no registran', async () => {
    const k = await seedCase();
    const ids = await stepIds(k.planId);
    const bad: [string, Record<string, Record<string, unknown>>][] = [
      ['id en un pago', { [ids[0]!]: { id: 5 } }],
      ['type en un pago', { [ids[0]!]: { type: 'wait' } }],
      ['receipt_message_id en un pago', { [ids[0]!]: { receipt_message_id: '1' } }],
      ['id en un mensaje', { [ids[1]!]: { id: 7, text: 'Hola de nuevo' } }],
    ];
    for (const [name, edits] of bad) {
      const r = await approve(k.caseId, { plan_version: 1, edits });
      expect([name, r.statusCode, r.json().error]).toEqual([name, 422, 'invalid_edits']);
      expect(r.json().message).toContain('solo se puede editar');
    }
    expect((await pool.query('SELECT count(*) FROM approvals')).rows[0].count).toBe('0');
  });

  it('lista blanca: los campos permitidos de cada tipo se aprueban y el id queda el del paso', async () => {
    const k = await seedCase(plan({ steps: [
      { type: 'manual', action: 'register_payment', amount: 1000, account: 'MP' },
      { type: 'manual', action: 'dispatch', group_id: 'g1' },
      { type: 'manual', action: 'team_task', description: 'Armar', details: { a: 1 } },
      { type: 'backoffice_change', action: 'update_shipping', fields: { city: 'Salta' } },
      { type: 'backoffice_change', action: 'create_ticket', ticket_type: 'consulta', summary: 'Algo' },
      { type: 'customer_message', text: 'Listo' },
      { type: 'wait', wait_for: 'customer', reason: 'espera' },
    ] }));
    const ids = await stepIds(k.planId);
    const r = await approve(k.caseId, { plan_version: 1, edits: {
      [ids[0]!]: { amount: 2000, account: 'Banco', operation_number: '77', group_id: 'g9' },
      [ids[1]!]: { group_id: 'g2' },
      [ids[2]!]: { description: 'Armar bien', details: { b: 2 } },
      [ids[3]!]: { fields: { city: 'Jujuy' } },
      [ids[4]!]: { ticket_type: 'reclamo', summary: 'Otro' },
      [ids[5]!]: { text: 'Listo, gracias' },
    } });
    expect(r.statusCode).toBe(200);
    const a = (await get(`/api/cases/${k.caseId}`)).json().approval;
    expect(a.approved.map((s: { id: number }) => s.id)).toEqual(ids.slice(0, 7));
    expect(a.approved[0]).toMatchObject({ amount: 2000, account: 'Banco', operation_number: '77', group_id: 'g9' });
  });

  it('la bandeja marca approved cuando el tramo ya se aprobó', async () => {
    const k = await seedCase();
    expect((await get('/api/inbox')).json().items[0].approved).toBe(false);
    await approve(k.caseId, { plan_version: 1 });
    expect((await get('/api/inbox')).json().items[0].approved).toBe(true);
  });

  it('aprobar un caso resuelto o pendiente: 409 y no registra nada', async () => {
    for (const st of ['resolved', 'pending'] as const) {
      const k = await seedCase(plan(), await customer(`C ${st}`));
      await setCaseStatus(pool, String(k.caseId), st, st === 'pending' ? 'motivo' : undefined);
      const r = await approve(k.caseId, { plan_version: 1 });
      expect([st, r.statusCode, r.json().error]).toEqual([st, 409, st]);
    }
    expect((await pool.query('SELECT count(*) FROM approvals')).rows[0].count).toBe('0');
  });

  it('cuerpo inválido o caso inexistente', async () => {
    const k = await seedCase();
    expect((await approve(k.caseId, {})).statusCode).toBe(400);
    expect((await approve(k.caseId, { plan_version: 'uno' })).statusCode).toBe(400);
    expect((await approve(9999, { plan_version: 1 })).statusCode).toBe(404);
  });
});

describe('aprobar con una pregunta del agente sin responder (Necesita respuesta)', () => {
  it('422 y no registra nada; respondida, se puede aprobar', async () => {
    const k = await seedCase(plan({ steps: [{ type: 'panel_question', question: '¿Qué cuenta?', options: ['MP', 'Banco'] }, { type: 'customer_message', text: 'Ya lo reviso' }, { type: 'wait', wait_for: 'team', reason: 'r' }] }));
    const [qid] = await stepIds(k.planId);
    const version = (await get(`/api/cases/${k.caseId}`)).json().plan.version;
    const r = await post(`/api/cases/${k.caseId}/approve`, { plan_version: version });
    expect(r.statusCode).toBe(422);
    expect(r.json().error).toBe('unanswered_question');
    expect((await pool.query('SELECT count(*) FROM approvals')).rows[0].count).toBe('0');
    await post(`/api/cases/${k.caseId}/answer`, { step_id: qid, answer: 'MP' });
    expect((await post(`/api/cases/${k.caseId}/approve`, { plan_version: version })).statusCode).toBe(200);
  });
});

describe('POST /api/cases/:id/pending', () => {
  it('motivo obligatorio (no vacío, máx. 500): sin él 400 y el estado no cambia', async () => {
    const k = await seedCase();
    for (const body of [{}, { reason: '' }, { reason: '   ' }, { reason: 'x'.repeat(501) }, { reason: 5 }]) {
      const r = await post(`/api/cases/${k.caseId}/pending`, body);
      expect(r.statusCode).toBe(400);
      expect(r.json().message).toContain('motivo');
    }
    expect((await get(`/api/cases/${k.caseId}`)).json().case).toMatchObject({ status: 'to_review', pending_reason: null });
  });

  it('con motivo: estado pending y pending_reason; también aparece en la pestaña', async () => {
    const k = await seedCase();
    const r = await post(`/api/cases/${k.caseId}/pending`, { reason: ' esperando a Lucía ' });
    expect(r.statusCode).toBe(200);
    expect((await get(`/api/cases/${k.caseId}`)).json().case).toMatchObject({ status: 'pending', pending_reason: 'esperando a Lucía' });
    expect((await get('/api/inbox')).json().counts.pending).toBe(1);
  });

  it('caso inexistente 404; caso resuelto 409', async () => {
    const k = await seedCase();
    expect((await post('/api/cases/9999/pending', { reason: 'x' })).statusCode).toBe(404);
    await setCaseStatus(pool, k.caseId, 'resolved');
    expect((await post(`/api/cases/${k.caseId}/pending`, { reason: 'x' })).statusCode).toBe(409);
  });
});

describe('POST /api/cases/:id/answer', () => {
  const withQuestion = () => seedCase(plan({ steps: [{ type: 'panel_question', question: '¿Qué cuenta?', options: ['MP', 'Banco'] }] }));

  it('guarda la respuesta, programa la replanificación ya y la muestra en el caso', async () => {
    const k = await withQuestion();
    const [qid] = await stepIds(k.planId);
    const r = await post(`/api/cases/${k.caseId}/answer`, { step_id: qid, answer: ' MP ' });
    expect(r.statusCode).toBe(200);
    const q = (await pool.query('SELECT customer_id, reason, due_at <= now() AS due FROM replan_queue')).rows;
    expect(q).toEqual([{ customer_id: String(k.customerId), reason: 'panel_answer', due: true }]);
    expect((await get(`/api/cases/${k.caseId}`)).json().panel_questions).toEqual([{ step_id: qid, question: '¿Qué cuenta?', options: ['MP', 'Banco'], answer: 'MP' }]);
    // responder otra vez reemplaza
    expect((await post(`/api/cases/${k.caseId}/answer`, { step_id: String(qid), answer: 'Banco' })).statusCode).toBe(200);
    expect((await get(`/api/cases/${k.caseId}`)).json().panel_questions[0].answer).toBe('Banco');
  });

  it('respuesta vacía, paso que no es pregunta o de otro plan: rechazado, sin guardar ni programar', async () => {
    const k = await withQuestion();
    const [qid] = await stepIds(k.planId);
    const other = await seedCase();
    const [otherStep] = await stepIds(other.planId);
    for (const body of [{ step_id: qid, answer: '' }, { step_id: qid }, { answer: 'x' }, { step_id: otherStep, answer: 'x' }, { step_id: 99999, answer: 'x' }]) {
      const r = await post(`/api/cases/${k.caseId}/answer`, body);
      expect(r.statusCode === 400 || r.statusCode === 422).toBe(true);
    }
    expect((await post(`/api/cases/${k.caseId}/answer`, { step_id: otherStep, answer: 'x' })).statusCode).toBe(422);
    expect((await pool.query('SELECT count(*) FROM replan_queue')).rows[0].count).toBe('0');
    expect((await get(`/api/cases/${k.caseId}`)).json().panel_questions[0].answer).toBeNull();
  });
});

describe('GET /api/history (S7: Historial)', () => {
  const when = (id: string | number, iso: string) => pool.query('UPDATE approvals SET approved_at = $2 WHERE case_id = $1', [id, iso]);

  it('aprobaciones y casos dejados pendientes, agrupados por día (hora de Buenos Aires), lo más nuevo primero', async () => {
    const edited = await seedCase(plan({ wants_now: 'Pagó y pide despacho' }), await customer('Ana Pérez', '5492604123456'));
    const plain = await seedCase(plan({ wants_now: 'Quiere confirmar su pago' }), await customer('Bea Gómez', '5492995387712'));
    const old = await seedCase(plan({ wants_now: 'Pago de la semana pasada' }), await customer('Cora Ruiz', '5492611234567'));
    const later = await seedCase(plan({ wants_now: 'Espera a Katia' }), await customer('Dora Paz', '5493512409934'));
    const ids = await stepIds(edited.planId);
    expect((await post(`/api/cases/${edited.caseId}/approve`, { plan_version: 1, edits: { [ids[0]!]: { amount: 1500 } } })).statusCode).toBe(200);
    expect((await post(`/api/cases/${plain.caseId}/approve`, { plan_version: 1 })).statusCode).toBe(200);
    expect((await post(`/api/cases/${old.caseId}/approve`, { plan_version: 1 })).statusCode).toBe(200);
    expect((await post(`/api/cases/${later.caseId}/pending`, { reason: 'esperando a Lucía' })).statusCode).toBe(200);
    await when(edited.caseId, '2026-11-21T13:20:00Z'); // 10:20 en Buenos Aires
    await when(plain.caseId, '2026-11-21T02:30:00Z'); // 23:30 del día anterior en Buenos Aires
    await when(old.caseId, '2026-11-18T21:00:00Z');
    await pool.query(`UPDATE cases SET updated_at = '2026-11-21T15:00:00Z' WHERE id = $1`, [later.caseId]);

    const r = await get('/api/history');
    expect(r.statusCode).toBe(200);
    const b = r.json();
    expect(b.total).toBe(4);
    expect(b.days.map((d: { day: string }) => d.day)).toEqual(['2026-11-21', '2026-11-20', '2026-11-18']);
    expect(b.days[0].items.map((i: { customer_name: string }) => i.customer_name)).toEqual(['Dora Paz', 'Ana Pérez']);
    expect(b.days[1].items.map((i: { customer_name: string }) => i.customer_name)).toEqual(['Bea Gómez']);
    const [dora, ana] = b.days[0].items;
    expect(ana).toMatchObject({ kind: 'approved', case_id: edited.caseId, customer_phone: '549*******456', wants_now: 'Pagó y pide despacho', edited: true, plan_version: 1, reason: null });
    expect(new Date(ana.at).toISOString()).toBe('2026-11-21T13:20:00.000Z');
    expect(ana.proposed[0]).toMatchObject({ action: 'register_payment', amount: 1000 });
    expect(ana.approved[0]).toMatchObject({ action: 'register_payment', amount: 1500 });
    expect(dora).toMatchObject({ kind: 'pending', case_id: later.caseId, wants_now: 'Espera a Katia', edited: false, reason: 'esperando a Lucía', proposed: null, approved: null });
    expect(b.days[1].items[0]).toMatchObject({ kind: 'approved', edited: false });
    expect(b.days[1].items[0].approved).toEqual(b.days[1].items[0].proposed);
  });

  it('no incluye casos sin aprobar ni resueltos; sin nada, lista vacía', async () => {
    expect((await get('/api/history')).json()).toEqual({ total: 0, days: [] });
    const k = await seedCase();
    await seedCase();
    await setCaseStatus(pool, k.caseId, 'resolved');
    expect((await get('/api/history')).json()).toEqual({ total: 0, days: [] });
  });
});

describe('GET /api/events (S5)', () => {
  it('emite inbox cuando entra un plan o un mensaje y cierra limpio al desconectarse', async () => {
    await app.close();
    app = await boot(fakeBackoffice(), { ssePollMs: 30 });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const url = `http://127.0.0.1:${(app.server.address() as { port: number }).port}/api/events`;
    const ctl = new AbortController();
    const res = await fetch(url, { headers: { cookie }, signal: ctl.signal });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let seen = '';
    const until = async (needle: string, n = 1) => {
      const t0 = Date.now();
      while (seen.split(needle).length - 1 < n) {
        if (Date.now() - t0 > 3000) throw new Error(`no llegó ${needle}: ${JSON.stringify(seen)}`);
        const { value, done } = await Promise.race([reader.read(), new Promise<{ value: undefined; done: true }>((r) => setTimeout(() => r({ value: undefined, done: true }), 3000))]);
        if (done) break;
        seen += dec.decode(value);
      }
    };
    await until(':'); // saludo inicial
    expect(seen).not.toContain('event: inbox');
    await seedCase();
    await until('event: inbox');
    const afterPlan = seen.split('event: inbox').length - 1;
    await addMessage(pool, await customer(), { body: 'hola' });
    await until('event: inbox', afterPlan + 1);
    ctl.abort();
    await app.close(); // si la conexión no se cerrara, esto no termina
    app = await boot(fakeBackoffice());
  });
});
