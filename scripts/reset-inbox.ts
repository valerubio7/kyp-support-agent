// Vacía la bandeja (casos, planes, aprobaciones, respuestas del panel) y fija app_settings.agent_since = ahora.
// Conserva mensajes, clientas y contactos del equipo. Sin --yes solo informa.
import pg from 'pg';

// Orden respetando FKs: hijos antes que padres.
const TABLES = ['approvals', 'panel_answers', 'steps', 'plans', 'cases', 'replan_queue'] as const;

export interface ResetResult { done: boolean; counts: Record<string, number>; cutoff?: Date }

export async function resetInbox(pool: pg.Pool, yes: boolean): Promise<ResetResult> {
  const client = await pool.connect();
  const counts: Record<string, number> = {};
  try {
    await client.query('BEGIN');
    if (!yes) {
      for (const t of TABLES) counts[t] = (await client.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n;
      await client.query('ROLLBACK');
      return { done: false, counts };
    }
    await client.query('UPDATE cases SET current_plan_id = NULL');
    await client.query('UPDATE steps SET inherited_from = NULL');
    for (const t of TABLES) counts[t] = (await client.query(`DELETE FROM ${t}`)).rowCount ?? 0;
    const cutoff: Date = (await client.query('SELECT now() AS t')).rows[0].t;
    await client.query(
      `INSERT INTO app_settings (key, value) VALUES ('agent_since', $1)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [cutoff.toISOString()],
    );
    await client.query('COMMIT');
    return { done: true, counts, cutoff };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

if (import.meta.main) {
  if (!process.env.DATABASE_URL) {
    console.error('Uso: bun run reset-inbox --yes (con DATABASE_URL definida)');
    process.exit(1);
  }
  const yes = process.argv.includes('--yes');
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const r = await resetInbox(pool, yes);
    const list = Object.entries(r.counts).map(([t, n]) => `${t}: ${n}`).join(', ');
    if (!r.done) {
      console.error(`Borraría: ${list}. Conserva mensajes y clientas. Corré de nuevo con --yes para confirmar.`);
      process.exitCode = 1;
    } else console.log(`Borrado: ${list}\nagent_since = ${r.cutoff!.toISOString()}`);
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
