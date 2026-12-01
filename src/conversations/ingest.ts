import type pg from 'pg';
import type { InboundMessage } from '../messaging/port.js';
import type { ConversationDeps } from './deps.js';
import { MEDIA_URL_MISSING, saveMedia } from './media.js';
import { transcribeAudio } from './transcribe.js';

export type IngestResult = 'stored' | 'duplicate' | 'discarded';

function kindOf(m: InboundMessage): string {
  if (!m.media) return 'text';
  const mt = m.media.mimetype;
  if (!mt) return m.media.announced ? 'other' : 'text';
  if (mt.startsWith('image/')) return 'image';
  if (mt.startsWith('audio/')) return 'audio';
  if (mt.startsWith('application/')) return 'document';
  return 'other';
}

function originOf(sender: InboundMessage['sender'], fromTeamContact: boolean): string {
  switch (sender) {
    case 'contact':
      return fromTeamContact ? 'team' : 'customer';
    case 'api':
      return 'panel';
    case 'own_phone':
      return 'phone';
  }
}

/** Clasifica y guarda un mensaje neutral recibido; idempotente por whatsapp_id. Reutilizable por la puesta al día (S6). */
const ACTIVITY_MAX_AGE_MS = 24 * 3600_000;

const NAME_MAX_AGE_H = 24;

/** Nombre agendado > de perfil; solo consulta si falta o pasaron 24 h. Nunca lanza ni pisa el nombre actual si falla. */
async function refreshName({ pool, messaging }: ConversationDeps, customerId: number | string, contact: InboundMessage['contact']): Promise<void> {
  if (!messaging.contactName || !contact.phone) return;
  try {
    const due = await pool.query(
      `SELECT 1 FROM customers WHERE id = $1 AND (name_checked_at IS NULL OR name IS NULL OR name_checked_at < now() - make_interval(hours => $2))`,
      [customerId, NAME_MAX_AGE_H],
    );
    if (!due.rowCount) return;
    const { saved, profile } = await messaging.contactName(contact);
    const name = saved ?? profile;
    await pool.query(
      `UPDATE customers SET name_checked_at = now(),
         name = COALESCE($2, name), name_source = CASE WHEN $2::text IS NULL THEN name_source ELSE $3 END
       WHERE id = $1`,
      [customerId, name, saved ? 'saved' : 'profile'],
    );
  } catch (err) {
    console.error('No se pudo obtener el nombre del contacto:', (err as Error).message);
  }
}

export async function ingestMessage(deps: ConversationDeps, m: InboundMessage): Promise<IngestResult> {
  const { pool } = deps;
  if (m.chatKind !== 'direct') return 'discarded';

  const dup = await pool.query('SELECT media_path, media_error FROM messages WHERE whatsapp_id = $1', [m.id]);
  if (dup.rowCount) {
    const { media_path, media_error } = dup.rows[0];
    // Media pendiente (nunca bajada ni fallida): reintento por entrega repetida o puesta al día.
    if (m.media?.ref && media_path === null && (media_error === null || media_error === MEDIA_URL_MISSING))
      await saveMedia(deps, m, m.media.ref);
    await transcribeAudio(deps, m.id); // no-op salvo audio con media guardada y sin transcript ni error
    return 'duplicate';
  }

  const { phone, lid } = m.contact;

  let customerId: number | null = null;
  let teamContactId: number | null = null;
  const teamContact = phone
    ? (await pool.query('SELECT id FROM team_contacts WHERE phone = $1', [phone])).rows[0]
    : undefined;
  if (teamContact) {
    teamContactId = teamContact.id;
  } else {
    const found = (
      // Gana el customer del teléfono: así setear phone nunca choca con el UNIQUE.
      await pool.query(
        'SELECT id FROM customers WHERE phone = $1 OR whatsapp_lid = $2 ORDER BY (phone = $1) DESC NULLS LAST, id LIMIT 1',
        [phone, lid],
      )
    ).rows[0];
    if (found) {
      customerId = found.id;
      // shortcut: si el lid ya es de otro customer (creado antes de resolverse) no se fusionan; queda duplicada hasta que haga falta fusionar.
      await pool.query(
        `UPDATE customers SET phone = COALESCE(phone, $2),
           whatsapp_lid = CASE WHEN whatsapp_lid IS NULL AND NOT EXISTS (SELECT 1 FROM customers WHERE whatsapp_lid = $3) THEN $3 ELSE whatsapp_lid END
         WHERE id = $1`,
        [customerId, phone, lid],
      );
    } else {
      // ON CONFLICT: dos webhooks simultáneos de un customer nuevo no deben chocar con el UNIQUE.
      const ins = await pool.query(
        'INSERT INTO customers (phone, whatsapp_lid) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id',
        [phone, lid],
      );
      customerId =
        ins.rows[0]?.id ??
        (await pool.query('SELECT id FROM customers WHERE phone = $1 OR whatsapp_lid = $2 ORDER BY id LIMIT 1', [phone, lid]))
          .rows[0].id;
    }
  }

  if (customerId !== null) await refreshName(deps, customerId, m.contact);

  const outbound = m.sender !== 'contact';
  const origin = originOf(m.sender, !!teamContactId);
  const r = await pool.query(
    `INSERT INTO messages (whatsapp_id, customer_id, team_contact_id, direction, origin, kind, body, quoted_whatsapp_id,
                           media_mimetype, media_filename, sent_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, $11)
     ON CONFLICT (whatsapp_id) DO NOTHING`,
    [
      m.id, customerId, teamContactId, outbound ? 'outbound' : 'inbound', origin, kindOf(m), m.text,
      m.quotedId, m.media?.mimetype ?? null, m.media?.filename ?? null, m.sentAt,
    ],
  );
  if (!r.rowCount) return 'duplicate';
  if (m.media?.ref) {
    await saveMedia(deps, m, m.media.ref);
    await transcribeAudio(deps, m.id);
  } else if (m.media?.announced) await pool.query('UPDATE messages SET media_error = $2 WHERE whatsapp_id = $1', [m.id, MEDIA_URL_MISSING]);
  // Solo lo reciente dispara al agente: el historial viejo que trae la puesta al día se guarda pero no genera planes.
  // Además, nada anterior a app_settings.agent_since (ver `bun run reset-inbox`). Una consulta por PK, solo con mensajes nuevos.
  const since = (await pool.query(`SELECT value FROM app_settings WHERE key = 'agent_since'`)).rows[0]?.value;
  const recent = Date.now() - m.sentAt.getTime() <= ACTIVITY_MAX_AGE_MS && (!since || m.sentAt >= new Date(since));
  if (customerId !== null && recent && (origin === 'customer' || origin === 'phone') && deps.onCustomerActivity) {
    // Una falla al programar la replanificación no debe perder el mensaje ya guardado.
    await deps.onCustomerActivity(Number(customerId), origin).catch((err) =>
      console.error('No se pudo avisar actividad de la clienta:', (err as Error).message),
    );
  }
  return 'stored';
}
