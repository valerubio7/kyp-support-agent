import type pg from 'pg';

export type ReplanHandler = (customerId: number, reason: string) => Promise<void>;

/** Programa (o reinicia; con escrituras simultáneas gana la espera más larga) la replanificación de la clienta: una fila por clienta, vence en `delayMs`. Persistida en Postgres: sobrevive a reinicios. */
export async function scheduleReplan(pool: pg.Pool, customerId: number | string, reason: string, delayMs = 90_000): Promise<void> {
  await pool.query(
    `INSERT INTO replan_queue (customer_id, due_at, reason) VALUES ($1, now() + $2 * interval '1 millisecond', $3)
     ON CONFLICT (customer_id) DO UPDATE SET due_at = GREATEST(replan_queue.due_at, EXCLUDED.due_at), reason = EXCLUDED.reason`,
    [customerId, delayMs, reason],
  );
}

/**
 * Toma de forma atómica hasta `limit` filas vencidas (SKIP LOCKED: pollers simultáneos no se pisan) y llama a `handle` por cada una.
 * Un error del handler se loguea y no frena a las demás. Devuelve cuántas tomó.
 * shortcut: la fila se borra al tomarla; si el proceso muere o el handler falla, esa replanificación se pierde
 * (el próximo mensaje de la clienta la vuelve a programar); pasar a reintento con contador cuando el agente exista y falle seguido.
 */
export async function pollReplans(pool: pg.Pool, handle: ReplanHandler, limit = 10): Promise<number> {
  const { rows } = await pool.query<{ customer_id: string; reason: string }>(
    `DELETE FROM replan_queue WHERE customer_id IN (
       SELECT customer_id FROM replan_queue WHERE due_at <= now() ORDER BY due_at LIMIT $1 FOR UPDATE SKIP LOCKED
     ) RETURNING customer_id, reason`,
    [limit],
  );
  for (const r of rows) {
    try {
      await handle(Number(r.customer_id), r.reason);
    } catch (err) {
      console.error(`Replanificación fallida para la clienta ${r.customer_id} (se pierde):`, (err as Error).message);
    }
  }
  return rows.length;
}

/** Revisa la cola cada `intervalMs`. Devuelve stop(). Nunca lanza: un error de base se loguea y sigue. */
export function startReplanPoller({ pool, intervalMs, handle }: { pool: pg.Pool; intervalMs: number; handle: ReplanHandler }): () => void {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return; // no se solapan vueltas
    running = true;
    try {
      while ((await pollReplans(pool, handle)) > 0);
    } catch (err) {
      console.error('Poller de replanificación:', (err as Error).message);
    } finally {
      running = false;
    }
  }, intervalMs);
  return () => clearInterval(timer);
}
