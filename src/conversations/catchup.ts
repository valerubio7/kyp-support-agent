import type pg from 'pg';
import type { ContactIdentity, MessagingPort } from '../messaging/port.js';
import type { ConversationDeps } from './deps.js';
import { ingestMessage } from './ingest.js';

const CHATS = 100;
const MESSAGES = 50;
const MARGIN_S = 60; // holgura sobre el último guardado: relojes y orden de llegada no son exactos; la ingesta es idempotente.

/** Desde cuándo pedir un chat: el último guardado, o la media pendiente más vieja si la hay; undefined si no hay nada guardado. */
async function sinceOf(pool: pg.Pool, { phone, lid }: ContactIdentity): Promise<Date | undefined> {
  const r = await pool.query(
    `SELECT floor(extract(epoch FROM LEAST(max(m.sent_at),
              min(m.sent_at) FILTER (WHERE m.media_path IS NULL AND m.media_error IS NULL AND m.kind <> 'text'))))::bigint AS since
       FROM messages m
       LEFT JOIN customers c ON c.id = m.customer_id
       LEFT JOIN team_contacts t ON t.id = m.team_contact_id
      WHERE c.whatsapp_lid = $1 OR c.phone = $2 OR t.phone = $2`,
    [lid, phone],
  );
  const since = r.rows[0].since;
  return since === null ? undefined : new Date((Number(since) - MARGIN_S) * 1000);
}

/** S6: pasa los últimos mensajes de los chats recientes por la ingesta (idempotente). Devuelve false si falló el listado. Nunca lanza: arrancar no depende del proveedor de mensajería. */
export async function catchUp(opts: {
  pool: pg.Pool;
  messaging: MessagingPort;
  mediaDir?: string;
  transcriber?: ConversationDeps['transcriber'];
  onCustomerActivity?: ConversationDeps['onCustomerActivity'];
  log?: (...a: unknown[]) => void;
}): Promise<boolean> {
  const { pool, messaging, mediaDir, transcriber, onCustomerActivity, log = console.error } = opts;
  try {
    let stored = 0;
    for (const chat of (await messaging.listRecentChats(CHATS)).filter((c) => c.kind === 'direct')) {
      // Aislado por chat: uno que falla se loguea y no frena a los demás.
      try {
        // Viejos primero, para que customers y lids se creen en orden cronológico.
        const msgs = (await messaging.chatMessages(chat.id, MESSAGES, await sinceOf(pool, chat.contact))).sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime());
        for (const msg of msgs)
          if ((await ingestMessage({ pool, messaging, mediaDir, transcriber, onCustomerActivity }, msg)) === 'stored') stored++;
      } catch (err) {
        log(`Puesta al día: falló el chat ${chat.id}:`, (err as Error).message);
      }
    }
    console.log(`Puesta al día: ${stored} mensajes nuevos`);
    return true;
  } catch (err) {
    log('Puesta al día fallida (la app sigue):', (err as Error).message);
    return false;
  }
}

/** Reintenta catchUp con espera fija mientras falle el listado (p. ej. WAHA 422 sincronizando); tras maxAttempts se rinde y lo loguea. Nunca lanza. */
export async function catchUpWithRetry(
  opts: Parameters<typeof catchUp>[0],
  { maxAttempts = 10, delayMs = 30_000, sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) } = {},
): Promise<void> {
  const log = opts.log ?? console.error;
  for (let i = 1; i <= maxAttempts; i++) {
    if (await catchUp(opts)) return;
    if (i < maxAttempts) await sleep(delayMs);
  }
  log(`Puesta al día: se rinde tras ${maxAttempts} intentos`);
}
