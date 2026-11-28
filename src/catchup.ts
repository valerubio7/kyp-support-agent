import type pg from 'pg';
import { ingestMessage, isIndividualChat } from './ingest.js';
import type { Waha } from './waha.js';

const CHATS = 100;
const MESSAGES = 50;
const MARGIN_S = 60; // holgura sobre el último guardado: relojes y orden de llegada no son exactos; la ingesta es idempotente.

/** Desde cuándo pedir un chat (segundos unix): el último guardado, o la media pendiente más vieja si la hay; undefined si no hay nada guardado. */
async function sinceOf(pool: pg.Pool, chatId: string): Promise<number | undefined> {
  const isLid = chatId.endsWith('@lid');
  const phone = isLid ? null : chatId.split('@')[0]!.replace(/\D/g, '');
  const r = await pool.query(
    `SELECT floor(extract(epoch FROM LEAST(max(m.enviado_at),
              min(m.enviado_at) FILTER (WHERE m.media_path IS NULL AND m.media_error IS NULL AND m.tipo <> 'texto'))))::bigint AS since
       FROM mensajes m
       LEFT JOIN clientas c ON c.id = m.clienta_id
       LEFT JOIN contactos_equipo e ON e.id = m.contacto_id
      WHERE c.wa_lid = $1 OR c.telefono = $2 OR e.telefono = $2`,
    [isLid ? chatId : null, phone],
  );
  const since = r.rows[0].since;
  return since === null ? undefined : Number(since) - MARGIN_S;
}

/** S6: pasa los últimos mensajes de los chats recientes por la ingesta (idempotente). Nunca lanza: arrancar no depende de WAHA. */
export async function catchUp(opts: {
  pool: pg.Pool;
  waha: Waha;
  mediaDir?: string;
  session: string;
  log?: (...a: unknown[]) => void;
}): Promise<void> {
  const { pool, waha, mediaDir, session, log = console.error } = opts;
  try {
    let stored = 0;
    for (const chat of (await waha.listChats(session, CHATS)).filter((c) => isIndividualChat(c.id))) {
      // Aislado por chat: uno que falla se loguea y no frena a los demás.
      try {
        // Viejos primero, para que clientas y @lid se creen en orden cronológico.
        const msgs = (await waha.chatMessages(session, chat.id, MESSAGES, await sinceOf(pool, chat.id))).sort((a, b) => a.timestamp - b.timestamp);
        for (const msg of msgs)
          if ((await ingestMessage({ pool, waha, mediaDir }, { ...msg, session })) === 'stored') stored++;
      } catch (err) {
        log(`Puesta al día: falló el chat ${chat.id}:`, (err as Error).message);
      }
    }
    console.log(`Puesta al día: ${stored} mensajes nuevos`);
  } catch (err) {
    log('Puesta al día fallida (la app sigue):', (err as Error).message);
  }
}
