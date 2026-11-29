import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type pg from 'pg';
import type { Waha } from './waha.js';

export interface WahaMessage {
  id: string;
  timestamp: number;
  from: string;
  to: string;
  fromMe: boolean;
  source?: string;
  body?: string | null;
  hasMedia?: boolean;
  media?: { url?: string | null; mimetype?: string | null; filename?: string | null } | null;
  replyTo?: { id?: string | null } | null;
  session: string;
}

// Marca "sin URL": no cuenta como pendiente (no traba la puesta al día) pero se reintenta si una entrega posterior trae la URL.
const SIN_URL = 'WAHA no entregó la URL de la media';

export type IngestResult = 'stored' | 'duplicate' | 'discarded';

// Teléfono = dígitos del id de WhatsApp sin sufijo (5493434802909@c.us → 5493434802909); es el formato de clientas.telefono y contactos_equipo.telefono.
const phoneOf = (id: string) => id.split('@')[0]!.replace(/\D/g, '');

function tipoOf(m: WahaMessage): string {
  const mt = m.media?.mimetype;
  if (!mt) return m.hasMedia ? 'otro' : 'texto';
  if (mt.startsWith('image/')) return 'imagen';
  if (mt.startsWith('audio/')) return 'audio';
  if (mt.startsWith('application/')) return 'documento';
  return 'otro';
}

/** Allowlist de chats individuales: grupos, estados, canales y listas de difusión quedan afuera. */
export const isIndividualChat = (chat: string) => /@(c\.us|s\.whatsapp\.net|lid)$/.test(chat);

// Nombre en disco: hash del id (nunca el id, que trae @ y podría traer ../) + extensión saneada.
function mediaFileName(m: WahaMessage): string {
  const fromName = m.media?.filename?.match(/\.([A-Za-z0-9]{1,8})$/)?.[1];
  const fromMime = m.media?.mimetype?.split(';')[0]?.split('/')[1]?.match(/^[a-z0-9]{1,8}$/i)?.[0];
  return `${createHash('sha256').update(m.id).digest('hex').slice(0, 40)}.${(fromName ?? fromMime ?? 'bin').toLowerCase()}`;
}

async function saveMedia(
  { pool, waha, mediaDir }: Deps,
  m: WahaMessage,
  url: string,
): Promise<void> {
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
        'SELECT 1 FROM mensajes WHERE wa_id = $1 AND media_path IS NULL AND (media_error IS NULL OR media_error = $2)',
        [m.id, SIN_URL],
      );
      if (!pending.rowCount) return;
      try {
        if (!mediaDir) throw new Error('MEDIA_DIR no configurado');
        const path = join(mediaDir, mediaFileName(m));
        await waha.downloadMedia(url, path);
        await client.query('UPDATE mensajes SET media_path = $2, media_error = NULL WHERE wa_id = $1', [m.id, path]);
      } catch (err) {
        const reason = (err as Error).message.slice(0, 200);
        // Si este UPDATE falla se propaga (500): WAHA reintenta y la fila sigue pendiente, o sea recuperable.
        await client.query('UPDATE mensajes SET media_error = $2 WHERE wa_id = $1', [m.id, reason]);
      }
    } finally {
      // Si el unlock falla, la conexión se destruye (release(true)) para no devolver al pool una sesión con el lock tomado.
      await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [m.id]).catch(() => (unlockFailed = true));
    }
  } finally {
    client.release(unlockFailed);
  }
}

interface Deps {
  pool: pg.Pool;
  waha: Waha;
  mediaDir?: string;
}

/** Clasifica y guarda un mensaje de WAHA; idempotente por wa_id. Reutilizable por la puesta al día (S6). */
export async function ingestMessage(
  deps: Deps,
  m: WahaMessage,
): Promise<IngestResult> {
  const { pool, waha } = deps;
  const chat = m.fromMe ? m.to : m.from;
  if (!isIndividualChat(chat)) return 'discarded';

  const dup = await pool.query('SELECT media_path, media_error FROM mensajes WHERE wa_id = $1', [m.id]);
  if (dup.rowCount) {
    const { media_path, media_error } = dup.rows[0];
    // Media pendiente (nunca bajada ni fallida): reintento por webhook repetido o puesta al día.
    if (m.hasMedia && m.media?.url && media_path === null && (media_error === null || media_error === SIN_URL))
      await saveMedia(deps, m, m.media.url);
    return 'duplicate';
  }

  let lid: string | null = null;
  let phone: string | null = null;
  if (chat.endsWith('@lid')) {
    lid = chat;
    const pn = (await waha.resolveLid(m.session, lid)).pn;
    phone = pn ? phoneOf(pn) : null;
  } else {
    phone = phoneOf(chat);
  }

  let clientaId: number | null = null;
  let contactoId: number | null = null;
  const contacto = phone
    ? (await pool.query('SELECT id FROM contactos_equipo WHERE telefono = $1', [phone])).rows[0]
    : undefined;
  if (contacto) {
    contactoId = contacto.id;
  } else {
    const found = (
      // Gana la clienta del teléfono: así setear telefono nunca choca con el UNIQUE.
      await pool.query(
        'SELECT id FROM clientas WHERE telefono = $1 OR wa_lid = $2 ORDER BY (telefono = $1) DESC NULLS LAST, id LIMIT 1',
        [phone, lid],
      )
    ).rows[0];
    if (found) {
      clientaId = found.id;
      // shortcut: si el @lid ya es de otra clienta (creada antes de resolverse) no se fusionan; queda duplicada hasta que haga falta fusionar.
      await pool.query(
        `UPDATE clientas SET telefono = COALESCE(telefono, $2),
           wa_lid = CASE WHEN wa_lid IS NULL AND NOT EXISTS (SELECT 1 FROM clientas WHERE wa_lid = $3) THEN $3 ELSE wa_lid END
         WHERE id = $1`,
        [clientaId, phone, lid],
      );
    } else {
      // ON CONFLICT: dos webhooks simultáneos de una clienta nueva no deben chocar con el UNIQUE.
      const ins = await pool.query(
        'INSERT INTO clientas (telefono, wa_lid) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id',
        [phone, lid],
      );
      clientaId =
        ins.rows[0]?.id ??
        (await pool.query('SELECT id FROM clientas WHERE telefono = $1 OR wa_lid = $2 ORDER BY id LIMIT 1', [phone, lid]))
          .rows[0].id;
    }
  }

  const origen = !m.fromMe ? (contactoId ? 'equipo' : 'clienta') : m.source === 'api' ? 'panel' : 'celular';
  const r = await pool.query(
    `INSERT INTO mensajes (wa_id, clienta_id, contacto_id, direccion, origen, tipo, texto, cita_wa_id,
                           media_mimetype, media_filename, enviado_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, to_timestamp($11))
     ON CONFLICT (wa_id) DO NOTHING`,
    [
      m.id, clientaId, contactoId, m.fromMe ? 'saliente' : 'entrante', origen, tipoOf(m), m.body ?? null,
      m.replyTo?.id ?? null, m.media?.mimetype ?? null, m.media?.filename ?? null, m.timestamp,
    ],
  );
  if (!r.rowCount) return 'duplicate';
  if (m.hasMedia && m.media?.url) await saveMedia(deps, m, m.media.url);
  else if (m.hasMedia) await pool.query('UPDATE mensajes SET media_error = $2 WHERE wa_id = $1', [m.id, SIN_URL]);
  return 'stored';
}
