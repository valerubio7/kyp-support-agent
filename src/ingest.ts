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
  media?: { mimetype?: string | null; filename?: string | null } | null;
  replyTo?: { id?: string | null } | null;
  session: string;
}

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

/** Clasifica y guarda un mensaje de WAHA; idempotente por wa_id. Reutilizable por la puesta al día (S6). */
export async function ingestMessage(
  { pool, waha }: { pool: pg.Pool; waha: Waha },
  m: WahaMessage,
): Promise<IngestResult> {
  const chat = m.fromMe ? m.to : m.from;
  // Allowlist de chats individuales: grupos, estados, canales y listas de difusión quedan afuera.
  if (!/@(c\.us|s\.whatsapp\.net|lid)$/.test(chat)) return 'discarded';

  const dup = await pool.query('SELECT 1 FROM mensajes WHERE wa_id = $1', [m.id]);
  if (dup.rowCount) return 'duplicate';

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
  return r.rowCount ? 'stored' : 'duplicate';
}
