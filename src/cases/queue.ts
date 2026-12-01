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
 * Diseño del lease: `due_at` dice CUÁNDO toca y `claimed_until` QUIÉN la tiene tomada (hasta cuándo).
 * Tomar = poner `claimed_until = now() + lease` (SKIP LOCKED: pollers simultáneos no toman la misma). La fila NO se borra al tomarla,
 * así un crash o redeploy no pierde trabajo: al vencer el lease otro poller la retoma.
 * Al terminar bien se borra solo si `due_at` sigue siendo el que se tomó: si llegó un mensaje durante el procesamiento
 * (scheduleReplan movió `due_at`), la fila queda, se libera el lease y vuelve a correr cuando le toque.
 * Si el handler falla, la fila se reintenta tras `retryMs` y se loguea.
 * shortcut: un handler que falla siempre se reintenta cada `retryMs` sin tope; poner contador de intentos si el agente empieza a lanzar (runAgentTurn no lanza).
 */
export async function pollReplans(
  pool: pg.Pool,
  handle: ReplanHandler,
  limit = 10,
  { leaseMs = 600_000, retryMs = 60_000 }: { leaseMs?: number; retryMs?: number } = {},
): Promise<number> {
  // De a una clienta: el lease empieza justo antes de su turno, así no vence mientras espera detrás de otras del lote.
  // Una clienta se atiende a lo sumo una vez por pasada; si llegó otro mensaje durante su turno, corre en la próxima.
  const seen: string[] = [];
  while (seen.length < limit) {
    const {
      rows: [r],
    } = await pool.query<{ customer_id: string; reason: string; due_at: string }>(
      `UPDATE replan_queue SET claimed_until = now() + $1 * interval '1 millisecond' WHERE customer_id = (
         SELECT customer_id FROM replan_queue
          WHERE due_at <= now() AND (claimed_until IS NULL OR claimed_until <= now()) AND NOT (customer_id::text = ANY($2::text[]))
          ORDER BY due_at LIMIT 1 FOR UPDATE SKIP LOCKED
       ) RETURNING customer_id, reason, due_at::text AS due_at`, // texto: un Date de JS perdería los microsegundos y el DELETE condicional no coincidiría
      [leaseMs, seen],
    );
    if (!r) break;
    seen.push(r.customer_id);
    try {
      await handle(Number(r.customer_id), r.reason);
    } catch (err) {
      console.error(`Replanificación fallida para la clienta ${r.customer_id} (se reintenta en ${retryMs} ms):`, (err as Error).message);
      await pool
        .query(
          `UPDATE replan_queue SET claimed_until = NULL, due_at = GREATEST(due_at, now() + $2 * interval '1 millisecond') WHERE customer_id = $1`,
          [r.customer_id, retryMs],
        )
        .catch((e) => console.error('No se pudo reprogramar el reintento:', (e as Error).message));
      continue;
    }
    // El turno ya terminó bien: si falla confirmar, no se lo trata como turno fallido; el lease vence y se reintenta una vez más.
    try {
      const done = await pool.query('DELETE FROM replan_queue WHERE customer_id = $1 AND due_at = $2::timestamptz', [r.customer_id, r.due_at]);
      if (!done.rowCount) await pool.query('UPDATE replan_queue SET claimed_until = NULL WHERE customer_id = $1', [r.customer_id]);
    } catch (e) {
      console.error(`No se pudo confirmar la replanificación de la clienta ${r.customer_id}:`, (e as Error).message);
    }
  }
  return seen.length;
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
