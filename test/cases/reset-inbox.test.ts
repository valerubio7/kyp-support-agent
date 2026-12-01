import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { resetInbox } from '../../scripts/reset-inbox.js';
import { getOrOpenCase, savePlan } from '../../src/cases/repo.js';
import { ingestMessage } from '../../src/conversations/ingest.js';
import { runMigrations } from '../../src/platform/migrate.js';
import { freshPool, TEST_DATABASE_URL } from '../helpers.js';

let pool: pg.Pool;
const count = async (t: string) => (await pool.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n;
const INBOX = ['approvals', 'panel_answers', 'steps', 'plans', 'cases', 'replan_queue'];

beforeAll(async () => {
  pool = await freshPool();
  await runMigrations(pool);
});
afterAll(() => pool.end());
beforeEach(async () => {
  await pool.query('TRUNCATE messages, customers, team_contacts, app_settings RESTART IDENTITY CASCADE');
  await pool.query(`INSERT INTO customers (phone, name) VALUES ('111', 'Ana')`);
  await pool.query(`INSERT INTO team_contacts (name, phone) VALUES ('Eq', '999')`);
  await pool.query(`INSERT INTO messages (whatsapp_id, customer_id, direction, origin, kind, body, sent_at) VALUES ('w1', 1, 'inbound', 'customer', 'text', 'hola', now())`);
  const k = await getOrOpenCase(pool, 1);
  await savePlan(pool, k.id, { wants_now: 'x', panel_questions: [{ question: '¿?' }], steps: [{ type: 'customer_message', text: 'hola' }] }, null);
  const step = (await pool.query('SELECT id, plan_id FROM steps LIMIT 1')).rows[0];
  await pool.query(`INSERT INTO approvals (case_id, plan_id, plan_version, proposed, approved) VALUES ($1, $2, 1, '[]', '[]')`, [k.id, step.plan_id]);
  await pool.query(`INSERT INTO panel_answers (step_id, case_id, answer) VALUES ($1, $2, 'r')`, [step.id, k.id]);
  await pool.query(`INSERT INTO replan_queue (customer_id, due_at, reason) VALUES (1, now(), 'x')`);
});

describe('reset-inbox', () => {
  it('sin --yes no cambia nada y avisa qué borraría', async () => {
    const r = await resetInbox(pool, false);
    expect(r.done).toBe(false);
    expect(r.counts.cases).toBe(1);
    for (const t of INBOX) expect(await count(t)).toBeGreaterThan(0);
    expect(await count('app_settings')).toBe(0);
  });

  it('con --yes vacía la bandeja, conserva mensajes y clientas y fija agent_since', async () => {
    const r = await resetInbox(pool, true);
    expect(r.done).toBe(true);
    expect(r.counts).toMatchObject({ approvals: 1, panel_answers: 1, plans: 1, cases: 1, replan_queue: 1 });
    for (const t of INBOX) expect(await count(t)).toBe(0);
    expect(await count('messages')).toBe(1);
    expect(await count('customers')).toBe(1);
    expect(await count('team_contacts')).toBe(1);
    const v = (await pool.query(`SELECT value FROM app_settings WHERE key = 'agent_since'`)).rows[0].value;
    expect(new Date(v).toISOString()).toBe(r.cutoff!.toISOString());
  });

  it('después del reset un mensaje anterior al corte no agenda replanificación', async () => {
    await resetInbox(pool, true);
    const enqueue = async () => void (await pool.query(`INSERT INTO replan_queue (customer_id, due_at, reason) VALUES (1, now(), 'x')`));
    await ingestMessage({ pool, messaging: {} as never, onCustomerActivity: enqueue }, {
      id: 'w2', chatKind: 'direct', contact: { phone: '111', lid: null }, sender: 'contact', text: 'viejo',
      quotedId: null, sentAt: new Date(Date.now() - 1000), media: null,
    });
    expect(await count('replan_queue')).toBe(0);
    expect(await count('messages')).toBe(2);
  });

  it('consola: sin --yes sale con 1 y no toca nada; con --yes sale con 0', async () => {
    const run = async (...a: string[]) => {
      const p = Bun.spawn(['bun', 'scripts/reset-inbox.ts', ...a], { env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL }, stdout: 'pipe', stderr: 'pipe' });
      return { out: await new Response(p.stdout).text(), err: await new Response(p.stderr).text(), code: await p.exited };
    };
    const no = await run();
    expect(no.code).toBe(1);
    expect(no.err + no.out).toContain('--yes');
    expect(await count('cases')).toBe(1);
    const yes = await run('--yes');
    expect(yes.code).toBe(0);
    expect(yes.out).toContain('agent_since');
    expect(await count('cases')).toBe(0);
  });
});
