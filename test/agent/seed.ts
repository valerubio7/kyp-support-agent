import type pg from 'pg';

let n = 0;
/** Inserta un mensaje del hilo; `sent_at` crece con cada llamada para fijar el orden. */
export async function addMessage(
  pool: pg.Pool,
  customerId: number,
  m: { direction?: 'inbound' | 'outbound'; origin?: string; kind?: string; body?: string | null; transcript?: string | null; transcript_error?: string | null; media_path?: string | null; media_mimetype?: string | null },
): Promise<number> {
  const { direction = 'inbound', origin = 'customer', kind = 'text', body = null, transcript = null, transcript_error = null, media_path = null, media_mimetype = null } = m;
  n++;
  return (
    await pool.query(
      `INSERT INTO messages (whatsapp_id, customer_id, direction, origin, kind, body, transcript, transcript_error, media_path, media_mimetype, sent_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now() + $11 * interval '1 second') RETURNING id`,
      [`wa-${n}`, customerId, direction, origin, kind, body, transcript, transcript_error, media_path, media_mimetype, n],
    )
  ).rows[0].id;
}
