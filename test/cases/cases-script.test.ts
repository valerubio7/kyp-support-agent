import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { formatCases } from '../../scripts/cases.js';
import { getOrOpenCase, savePlan } from '../../src/cases/repo.js';
import { runMigrations } from '../../src/platform/migrate.js';
import { freshPool, TEST_DATABASE_URL } from '../helpers.js';

let pool: pg.Pool;
beforeAll(async () => {
  pool = await freshPool();
  await runMigrations(pool);
});
afterAll(() => pool.end());
beforeEach(async () => {
  await pool.query('TRUNCATE messages, customers, team_contacts RESTART IDENTITY CASCADE');
  await pool.query(`INSERT INTO customers (phone, name) VALUES ('5491111', 'Ana'), ('5492222', 'Bea'), ('5493333', 'Cami')`);
  const k = await getOrOpenCase(pool, 1);
  await savePlan(pool, k.id, { wants_now: 'cierra bolsa', panel_questions: [{ question: '¿Qué ofrecemos?' }], steps: [
    { type: 'manual', action: 'register_payment', amount: 12500.5, account: 'mp-katia', group_id: 'g7' },
    { type: 'manual', action: 'team_task', description: 'Armar la boleta con 4 musculosas', details: { bolsa: 'g7', cantidad: 4 } },
    { type: 'customer_message', text: 'Listo, ya cargué tu pago!' },
  ] }, null);
  const k2 = await getOrOpenCase(pool, 2);
  await pool.query(`UPDATE cases SET status = 'needs_answer', pending_reason = 'El agente falló: DeepSeek respondió 500' WHERE id = $1`, [k2.id]);
});

describe('bun run cases (S6)', () => {
  it('por teléfono: estado, motivo, qué quiere y pasos con tipo, acción y datos clave', async () => {
    const out = await formatCases(pool, '5491111');
    expect(out).toContain('5491111');
    expect(out).toContain('needs_answer');
    expect(out).toContain('cierra bolsa');
    expect(out).toMatch(/1\.\s+manual\s+register_payment/);
    expect(out).toContain('12500.5');
    expect(out).toContain('mp-katia');
    expect(out).toContain('g7');
    expect(out).toMatch(/2\.\s+manual\s+team_task/);
    expect(out).toContain('Armar la boleta con 4 musculosas');
    expect(out).toContain('cantidad');
    expect(out).toMatch(/3\.\s+customer_message/);
    expect(out).toContain('Listo, ya cargué tu pago!');
    expect(out).not.toContain('5492222');
  });

  it('caso fallido: muestra pending_reason y que no hay plan', async () => {
    const out = await formatCases(pool, '5492222');
    expect(out).toContain('El agente falló: DeepSeek respondió 500');
    expect(out).toContain('sin plan');
  });

  it('all: todas las clientas con caso, y la que no tiene no aparece', async () => {
    const out = await formatCases(pool, 'all');
    expect(out).toContain('5491111');
    expect(out).toContain('5492222');
    expect(out).not.toContain('5493333');
  });

  it('teléfono desconocido o sin caso: mensaje claro', async () => {
    expect(await formatCases(pool, '000')).toContain('No hay una clienta con el teléfono 000');
    expect(await formatCases(pool, '5493333')).toContain('sin caso abierto');
  });

  it('desde la consola: bun run cases <teléfono> usa DATABASE_URL, imprime y no escribe', async () => {
    const before = (await pool.query('SELECT count(*)::int AS n FROM cases')).rows[0].n;
    const p = Bun.spawn(['bun', 'scripts/cases.ts', '5491111'], { env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL }, stdout: 'pipe', stderr: 'pipe' });
    const [out, code] = [await new Response(p.stdout).text(), await p.exited];
    expect(code).toBe(0);
    expect(out).toContain('cierra bolsa');
    expect((await pool.query('SELECT count(*)::int AS n FROM cases')).rows[0].n).toBe(before);
  });

  it('sin argumento: uso y código 1', async () => {
    const p = Bun.spawn(['bun', 'scripts/cases.ts'], { env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL }, stdout: 'pipe', stderr: 'pipe' });
    expect(await p.exited).toBe(1);
    expect(await new Response(p.stderr).text()).toContain('Uso: bun run cases <teléfono|all>');
  });
});
