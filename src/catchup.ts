import type pg from 'pg';
import { ingestMessage, isIndividualChat } from './ingest.js';
import type { Waha } from './waha.js';

const CHATS = 100;
const MESSAGES = 50;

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
        const msgs = (await waha.chatMessages(session, chat.id, MESSAGES)).sort((a, b) => a.timestamp - b.timestamp);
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
