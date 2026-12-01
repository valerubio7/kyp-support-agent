import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { getOrOpenCase, savePlan, setCaseStatus } from '../../src/cases/repo.js';
import type { Plan } from '../../src/cases/plan.js';
import { runMigrations } from '../../src/platform/migrate.js';
import { freshPool } from '../helpers.js';

let pool: pg.Pool;
beforeAll(async () => {
  pool = await freshPool();
  await runMigrations(pool);
});
afterAll(() => pool.end());
beforeEach(async () => {
  await pool.query('TRUNCATE messages, customers, team_contacts RESTART IDENTITY CASCADE');
  await pool.query(`INSERT INTO customers (phone) VALUES ('1'), ('2')`);
});

const msg = { type: 'customer_message' as const, text: 'hola' };
const wait = { type: 'wait' as const, wait_for: 'customer' as const, reason: 'comprobante' };
const pay = { type: 'manual' as const, action: 'register_payment' as const, amount: 100, account: 'mp' };
const plan = (steps: Plan['steps'], over: Partial<Plan> = {}): Plan => ({ wants_now: 'cobrar', steps, panel_questions: [], ...over });
const one = async (sql: string, p: unknown[] = []) => (await pool.query(sql, p)).rows;

describe('casos (S3)', () => {
  it('getOrOpenCase: abre uno y devuelve el mismo mientras no esté resuelto', async () => {
    const a = await getOrOpenCase(pool, 1);
    expect(a.customer_id).toBe('1');
    expect(a.status).toBe('to_review');
    expect((await getOrOpenCase(pool, 1)).id).toBe(a.id);
    expect((await getOrOpenCase(pool, 2)).id).not.toBe(a.id);
    expect(await one('SELECT id FROM cases')).toHaveLength(2);
  });

  it('getOrOpenCase: dos llamadas simultáneas dejan un solo caso', async () => {
    const [a, b] = await Promise.all([getOrOpenCase(pool, 1), getOrOpenCase(pool, 1)]);
    expect(a.id).toBe(b.id);
    expect(await one('SELECT id FROM cases')).toHaveLength(1);
  });

  it('resuelto → caso nuevo, el viejo se conserva', async () => {
    const a = await getOrOpenCase(pool, 1);
    await setCaseStatus(pool, a.id, 'resolved');
    const b = await getOrOpenCase(pool, 1);
    expect(b.id).not.toBe(a.id);
    expect(b.status).toBe('to_review');
    expect((await one('SELECT status FROM cases ORDER BY id')).map((r) => r.status)).toEqual(['resolved', 'to_review']);
  });

  it('setCaseStatus guarda estado y motivo pendiente', async () => {
    const a = await getOrOpenCase(pool, 1);
    await setCaseStatus(pool, a.id, 'pending', 'falta el dato');
    expect((await one('SELECT status, pending_reason FROM cases'))[0]).toEqual({ status: 'pending', pending_reason: 'falta el dato' });
    await expect(setCaseStatus(pool, a.id, 'raro' as never)).rejects.toThrow();
  });

  it('savePlan: versión 1, pasos en orden, current_plan_id y estado to_review', async () => {
    const c = await getOrOpenCase(pool, 1);
    await pool.query(`INSERT INTO messages (whatsapp_id, customer_id, direction, origin, kind) VALUES ('w1', 1, 'inbound', 'customer', 'text')`);
    const r = await savePlan(pool, c.id, plan([pay, msg, wait]), 1);
    expect(r.version).toBe(1);
    expect(r.status).toBe('to_review');
    const p = (await one('SELECT * FROM plans'))[0];
    expect(p).toMatchObject({ case_id: c.id, version: 1, wants_now: 'cobrar', triggered_by_message_id: '1' });
    expect((await one('SELECT current_plan_id, status FROM cases'))[0]).toEqual({ current_plan_id: p.id, status: 'to_review' });
    const steps = await one('SELECT position, type, action, payload, status, inherited_from FROM steps ORDER BY position');
    expect(steps.map((s) => [s.position, s.type, s.action, s.status, s.inherited_from])).toEqual([
      [0, 'manual', 'register_payment', 'proposed', null],
      [1, 'customer_message', null, 'proposed', null],
      [2, 'wait', null, 'proposed', null],
    ]);
    expect(steps[0].payload).toEqual({ amount: 100, account: 'mp' });
    expect(steps[1].payload).toEqual({ text: 'hola' });
  });

  it('savePlan: needs_answer con panel_questions o con un paso panel_question', async () => {
    const c = await getOrOpenCase(pool, 1);
    expect((await savePlan(pool, c.id, plan([msg], { panel_questions: [{ question: '¿cuenta?' }] }), null)).status).toBe('needs_answer');
    expect((await one('SELECT status FROM cases'))[0].status).toBe('needs_answer');
    expect((await savePlan(pool, c.id, plan([{ type: 'panel_question', question: '¿?' }]), null)).status).toBe('needs_answer');
    expect((await savePlan(pool, c.id, plan([msg]), null)).status).toBe('to_review');
    expect((await one('SELECT status FROM cases'))[0].status).toBe('to_review');
  });

  it('savePlan: versión nueva, plan anterior intacto y pasos done heredados primero', async () => {
    const c = await getOrOpenCase(pool, 1);
    await savePlan(pool, c.id, plan([pay, msg, wait]), null);
    await pool.query(`UPDATE steps SET status = 'done' WHERE position = 0`);
    const old = (await one(`SELECT id FROM steps WHERE position = 0`))[0].id;
    const r = await savePlan(pool, c.id, plan([msg, wait]), null);
    expect(r.version).toBe(2);
    const steps = await one(
      `SELECT s.position, s.type, s.status, s.inherited_from, s.payload FROM steps s JOIN plans p ON p.id = s.plan_id WHERE p.version = 2 ORDER BY s.position`,
    );
    expect(steps.map((s) => [s.position, s.type, s.status, s.inherited_from])).toEqual([
      [0, 'manual', 'done', old],
      [1, 'customer_message', 'proposed', null],
      [2, 'wait', 'proposed', null],
    ]);
    expect(steps[0].payload).toEqual({ amount: 100, account: 'mp' });
    // el plan 1 no cambió
    expect(await one(`SELECT s.type, s.status FROM steps s JOIN plans p ON p.id = s.plan_id WHERE p.version = 1 ORDER BY s.position`)).toHaveLength(3);
    expect((await one('SELECT current_plan_id FROM cases'))[0].current_plan_id).toBe((await one('SELECT id FROM plans WHERE version = 2'))[0].id);
  });

  it('savePlan: un plan inválido lanza y no guarda nada', async () => {
    const c = await getOrOpenCase(pool, 1);
    await savePlan(pool, c.id, plan([msg]), null);
    const bad = plan([msg, pay]);
    await expect(savePlan(pool, c.id, bad, null)).rejects.toThrow(/último/);
    await expect(savePlan(pool, c.id, { wants_now: 'x', steps: [{ type: 'x' }], panel_questions: [] } as never, null)).rejects.toThrow(/desconocido/);
    expect(await one('SELECT id FROM plans')).toHaveLength(1);
    expect(await one('SELECT id FROM steps')).toHaveLength(1);
    expect((await one('SELECT status FROM cases'))[0].status).toBe('to_review');
  });

  it('savePlan: si falla a mitad (mensaje inexistente) hace rollback completo', async () => {
    const c = await getOrOpenCase(pool, 1);
    await expect(savePlan(pool, c.id, plan([msg]), 9999)).rejects.toThrow();
    expect(await one('SELECT id FROM plans')).toHaveLength(0);
    expect((await one('SELECT current_plan_id FROM cases'))[0].current_plan_id).toBeNull();
  });

  it('savePlan: dos simultáneos dan versiones distintas', async () => {
    const c = await getOrOpenCase(pool, 1);
    const [a, b] = await Promise.all([savePlan(pool, c.id, plan([msg]), null), savePlan(pool, c.id, plan([msg]), null)]);
    expect([a.version, b.version].sort()).toEqual([1, 2]);
  });
});
