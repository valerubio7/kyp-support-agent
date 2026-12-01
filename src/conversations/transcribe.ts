import type { ConversationDeps } from './deps.js';

/**
 * Transcribe un audio ya guardado en disco. Idempotente: solo actúa si no hay transcript ni transcript_error.
 * Nunca lanza por la transcripción: la falla queda en transcript_error (no se reintenta sola).
 * shortcut: inline en la misma entrega (audios cortos); con audios largos o mucho volumen, pasar a una cola.
 */
export async function transcribeAudio({ pool, transcriber }: ConversationDeps, whatsappId: string): Promise<void> {
  if (!transcriber) return;
  // Lock de sesión por mensaje en conexión dedicada: dos entregas simultáneas no transcriben dos veces.
  const client = await pool.connect();
  let unlockFailed = false;
  try {
    if (!(await client.query('SELECT pg_try_advisory_lock(hashtextextended($1, 1)) AS ok', [whatsappId])).rows[0].ok) return;
    try {
      const r = await client.query(
        `SELECT media_path, media_mimetype FROM messages
          WHERE whatsapp_id = $1 AND kind = 'audio' AND media_path IS NOT NULL AND transcript IS NULL AND transcript_error IS NULL`,
        [whatsappId],
      );
      if (!r.rowCount) return;
      try {
        const text = await transcriber.transcribe(r.rows[0].media_path, r.rows[0].media_mimetype ?? 'audio/ogg');
        await client.query('UPDATE messages SET transcript = $2 WHERE whatsapp_id = $1', [whatsappId, text]);
      } catch (err) {
        await client.query('UPDATE messages SET transcript_error = $2 WHERE whatsapp_id = $1', [
          whatsappId,
          (err as Error).message.slice(0, 200),
        ]);
      }
    } finally {
      await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 1))', [whatsappId]).catch(() => (unlockFailed = true));
    }
  } finally {
    client.release(unlockFailed);
  }
}
