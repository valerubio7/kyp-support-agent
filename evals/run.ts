// Evaluaciones (S7): corre cada fixture por runAgentTurn contra el modelo REAL y chequea lo esperado. No forma parte de `bun test`.
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import pg from 'pg';
import { createDeepSeek, DEFAULT_MODEL } from '../src/agent/deepseek/client.js';
import { runAgentTurn } from '../src/agent/turn.js';
import { runMigrations } from '../src/platform/migrate.js';
import { formatCases } from '../scripts/cases.js';
import { fakeBackoffice } from './backoffice.js';
import { check, type StoredPlan } from './check.js';
import { fixtures } from './cases/index.js';
import type { Fixture } from './fixture.js';
import { runAll } from './report.js';

const ASSETS = new URL('./assets', import.meta.url).pathname;
const VOICE = new URL('../config/voice.md', import.meta.url).pathname;

let seq = 0;
async function addMessages(pool: pg.Pool, customerId: number, msgs: Fixture['turns'][number]['messages']) {
  for (const m of msgs) {
    seq++;
    const kind = m.kind ?? 'text';
    const mine = m.from === 'katia';
    await pool.query(
      `INSERT INTO messages (whatsapp_id, customer_id, direction, origin, kind, body, transcript, media_path, media_mimetype, sent_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now() + $10 * interval '1 second')`,
      [`eval-${seq}`, customerId, mine ? 'outbound' : 'inbound', mine ? 'phone' : 'customer', kind, m.body ?? null, m.transcript ?? null,
       m.image ? resolve(ASSETS, m.image) : null, m.image ? 'image/png' : null, seq],
    );
  }
}

async function storedPlan(pool: pg.Pool, customerId: number): Promise<StoredPlan> {
  const k = (await pool.query(`SELECT status, current_plan_id FROM cases WHERE customer_id = $1 AND status <> 'resolved'`, [customerId])).rows[0];
  if (!k) return { status: 'sin caso', steps: [] };
  const steps = k.current_plan_id
    ? (await pool.query('SELECT type, action, payload FROM steps WHERE plan_id = $1 ORDER BY position', [k.current_plan_id])).rows
    : [];
  return { status: k.status, steps };
}

async function runFixture(pool: pg.Pool, base: ReturnType<typeof createDeepSeek>, f: Fixture) {
  // Solo para diagnóstico de las evals: guarda las respuestas de texto crudas del modelo (el plan, válido o rechazado).
  const raw: string[] = [];
  const model: typeof base = { complete: async (i) => { const r = await base.complete(i); if ('text' in r) raw.push(r.text); return r; } };
  const customerId = (await pool.query('INSERT INTO customers (phone, name) VALUES ($1,$2) RETURNING id', [f.phone, f.backoffice.customer.name])).rows[0].id as number;
  const backoffice = fakeBackoffice(f.backoffice);
  const fails: string[] = [];
  const summaries: string[] = [];
  for (const [i, turn] of f.turns.entries()) {
    await addMessages(pool, customerId, turn.messages);
    await runAgentTurn({ pool, model, backoffice, voicePath: VOICE }, customerId);
    const tag = f.turns.length > 1 ? `[turno ${i + 1}] ` : '';
    fails.push(...check(await storedPlan(pool, customerId), turn.expect).map((x) => tag + x));
    summaries.push(`${tag.trim()}\n${await formatCases(pool, f.phone)}`.trim());
  }
  // pending_reason solo tiene valor tras un turno fallido: savePlan lo pone en NULL al guardar un plan.
  const reason = (await pool.query('SELECT pending_reason FROM cases WHERE customer_id = $1', [customerId])).rows[0]?.pending_reason;
  if (reason) fails.push(`el turno falló: ${reason}`);
  if (reason) summaries.push(raw.map((t, i) => `respuesta cruda del modelo #${i + 1}:\n${t}`).join('\n'));
  return { fails, summary: summaries.join('\n') };
}

async function main() {
  const { DEEPSEEK_API_KEY, DEEPSEEK_MODEL, EVAL_DATABASE_URL } = process.env;
  if (!DEEPSEEK_API_KEY) {
    console.error('Falta DEEPSEEK_API_KEY: las evaluaciones corren contra el modelo real y no se ejecutaron. Ver evals/README.md.');
    process.exit(1);
  }
  if (!EVAL_DATABASE_URL) {
    console.error('Falta EVAL_DATABASE_URL (una base Postgres descartable; nunca DATABASE_URL). Ver evals/README.md.');
    process.exit(1);
  }
  const only = process.argv.slice(2);
  const selected = only.length ? fixtures.filter((f) => only.some((o) => f.id.includes(o))) : fixtures;
  if (!selected.length) {
    console.error(`Ningún caso coincide con: ${only.join(', ')}. Casos: ${fixtures.map((f) => f.id).join(', ')}`);
    process.exit(1);
  }

  // Schema propio y aislado: se crea, se usa y se borra; no se toca nada más de la base.
  const schema = `eval_${randomBytes(6).toString('hex')}`;
  const admin = new pg.Pool({ connectionString: EVAL_DATABASE_URL, max: 1 });
  let pool: pg.Pool | undefined;
  let created = false;
  let failed = 0;
  try {
    await admin.query(`CREATE SCHEMA ${schema}`);
    created = true;
    pool = new pg.Pool({ connectionString: EVAL_DATABASE_URL, options: `-c search_path=${schema}` });
    const model = createDeepSeek({ apiKey: DEEPSEEK_API_KEY, model: DEEPSEEK_MODEL || DEFAULT_MODEL });
    console.log(`Modelo: ${DEEPSEEK_MODEL || DEFAULT_MODEL} · casos: ${selected.length}\n`);
    await runMigrations(pool);
    const p = pool;
    failed = await runAll(selected, (f) => runFixture(p, model, f));
  } catch (e) {
    console.error(`Las evaluaciones no pudieron correr: ${e instanceof Error ? e.message : String(e)}`);
    failed = failed || 1;
  } finally {
    await pool?.end().catch(() => {});
    if (created) await admin.query(`DROP SCHEMA ${schema} CASCADE`).catch((e) => console.error(`No se pudo borrar el schema ${schema}: ${e instanceof Error ? e.message : String(e)}`));
    await admin.end().catch(() => {});
  }
  process.exit(failed ? 1 : 0);
}

if (import.meta.main) await main();
