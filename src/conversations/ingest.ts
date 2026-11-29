import type pg from 'pg';
import type { InboundMessage } from '../messaging/port.js';
import { SIN_URL, saveMedia, type MediaDeps } from './media.js';

export type IngestResult = 'stored' | 'duplicate' | 'discarded';

function tipoOf(m: InboundMessage): string {
  if (!m.media) return 'texto';
  const mt = m.media.mimetype;
  if (!mt) return 'otro';
  if (mt.startsWith('image/')) return 'imagen';
  if (mt.startsWith('audio/')) return 'audio';
  if (mt.startsWith('application/')) return 'documento';
  return 'otro';
}

/** Clasifica y guarda un mensaje entrante neutral; idempotente por wa_id. Reutilizable por la puesta al día (S6). */
export async function ingestMessage(deps: MediaDeps, m: InboundMessage): Promise<IngestResult> {
  const { pool } = deps;
  if (m.chatKind !== 'direct') return 'discarded';

  const dup = await pool.query('SELECT media_path, media_error FROM mensajes WHERE wa_id = $1', [m.id]);
  if (dup.rowCount) {
    const { media_path, media_error } = dup.rows[0];
    // Media pendiente (nunca bajada ni fallida): reintento por entrega repetida o puesta al día.
    if (m.media?.ref && media_path === null && (media_error === null || media_error === SIN_URL))
      await saveMedia(deps, m, m.media.ref);
    return 'duplicate';
  }

  const { phone, lid } = m.contact;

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
      // shortcut: si el lid ya es de otra clienta (creada antes de resolverse) no se fusionan; queda duplicada hasta que haga falta fusionar.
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

  const outbound = m.sender !== 'contact';
  const origen = !outbound ? (contactoId ? 'equipo' : 'clienta') : m.sender === 'api' ? 'panel' : 'celular';
  const r = await pool.query(
    `INSERT INTO mensajes (wa_id, clienta_id, contacto_id, direccion, origen, tipo, texto, cita_wa_id,
                           media_mimetype, media_filename, enviado_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, $11)
     ON CONFLICT (wa_id) DO NOTHING`,
    [
      m.id, clientaId, contactoId, outbound ? 'saliente' : 'entrante', origen, tipoOf(m), m.text,
      m.quotedId, m.media?.mimetype ?? null, m.media?.filename ?? null, m.sentAt,
    ],
  );
  if (!r.rowCount) return 'duplicate';
  if (m.media?.ref) await saveMedia(deps, m, m.media.ref);
  else if (m.media) await pool.query('UPDATE mensajes SET media_error = $2 WHERE wa_id = $1', [m.id, SIN_URL]);
  return 'stored';
}
