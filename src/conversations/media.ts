import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { InboundMessage } from '../messaging/port.js';
import type { ConversationDeps } from './deps.js';

// Marca "sin URL": no cuenta como pendiente (no traba la puesta al día) pero se reintenta si una entrega posterior trae la referencia.
// El texto se guarda en media_error y se compara por igualdad exacta: cambiarlo deja huérfanas las filas existentes.
export const MEDIA_URL_MISSING = 'no llegó la URL de la media';

// Nombre en disco: hash del id (nunca el id, que trae @ y podría traer ../) + extensión saneada.
function mediaFileName(m: InboundMessage): string {
  const fromName = m.media?.filename?.match(/\.([A-Za-z0-9]{1,8})$/)?.[1];
  const fromMime = m.media?.mimetype?.split(';')[0]?.split('/')[1]?.match(/^[a-z0-9]{1,8}$/i)?.[0];
  return `${createHash('sha256').update(m.id).digest('hex').slice(0, 40)}.${(fromName ?? fromMime ?? 'bin').toLowerCase()}`;
}

export async function saveMedia({ pool, messaging, mediaDir }: ConversationDeps, m: InboundMessage, ref: string): Promise<void> {
  // Claim: lock de sesión por mensaje en una conexión dedicada; si otra entrega ya está bajando este archivo, no se baja dos veces.
  // Se libera solo si la conexión muere. shortcut: ocupa una conexión del pool durante la descarga (máx. el timeout); con mucha concurrencia de media, subir el pool.
  const client = await pool.connect();
  let unlockFailed = false;
  try {
    const got = (await client.query('SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS ok', [m.id])).rows[0].ok;
    if (!got) return;
    try {
      // Revalidar dentro del lock: la entrega anterior pudo terminar entre el SELECT y el lock.
      const pending = await client.query(
        'SELECT 1 FROM messages WHERE whatsapp_id = $1 AND media_path IS NULL AND (media_error IS NULL OR media_error = $2)',
        [m.id, MEDIA_URL_MISSING],
      );
      if (!pending.rowCount) return;
      try {
        if (!mediaDir) throw new Error('MEDIA_DIR no configurado');
        const path = join(mediaDir, mediaFileName(m));
        await messaging.downloadMedia(ref, path);
        await client.query('UPDATE messages SET media_path = $2, media_error = NULL WHERE whatsapp_id = $1', [m.id, path]);
      } catch (err) {
        const reason = (err as Error).message.slice(0, 200);
        // Si este UPDATE falla se propaga (500): el proveedor reintenta y la fila sigue pendiente, o sea recuperable.
        await client.query('UPDATE messages SET media_error = $2 WHERE whatsapp_id = $1', [m.id, reason]);
      }
    } finally {
      // Si el unlock falla, la conexión se destruye (release(true)) para no devolver al pool una sesión con el lock tomado.
      await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [m.id]).catch(() => (unlockFailed = true));
    }
  } finally {
    client.release(unlockFailed);
  }
}
