import { scheduleReplan, startReplanPoller } from './cases/queue.js';
import { catchUp } from './conversations/catchup.js';
import { ingestMessage } from './conversations/ingest.js';
import { createWaha } from './messaging/waha/client.js';
import { wahaWebhook } from './messaging/waha/webhook.js';
import { loadConfig } from './platform/config.js';
import { createPool } from './platform/db.js';
import { buildServer } from './platform/http.js';
import { runMigrations } from './platform/migrate.js';
import { createGroq } from './transcription/groq/client.js';

let config;
try {
  config = loadConfig();
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}

const pool = createPool(config.DATABASE_URL);
const applied = await runMigrations(pool);
console.log(`Migraciones aplicadas: ${applied.join(', ') || 'ninguna'}`);

const waha = createWaha({
  url: config.WAHA_URL,
  apiKey: config.WAHA_API_KEY,
  session: config.WAHA_SESSION,
  mediaMaxBytes: config.MEDIA_MAX_BYTES,
});
// Agrupado (S4): cada mensaje nuevo de la clienta o del celular propio corre la replanificación a 90 s.
const REPLAN_DELAY_MS = 90_000;
const deps = {
  pool,
  messaging: waha,
  mediaDir: config.MEDIA_DIR,
  transcriber: createGroq({ apiKey: config.GROQ_API_KEY }),
  onCustomerActivity: (customerId: number, origin: string) => scheduleReplan(pool, customerId, origin, REPLAN_DELAY_MS),
};
const app = buildServer({
  pool,
  routes: [wahaWebhook({ hmacKey: config.WAHA_HMAC_KEY, resolveLid: waha.resolveLid, onMessage: (m) => ingestMessage(deps, m) })],
});
await app.listen({ port: config.PORT, host: '0.0.0.0' });
console.log(`Escuchando en :${config.PORT}`);
// Sin await: los webhooks entran mientras se pone al día; catchUp no lanza.
void catchUp(deps);
// shortcut: hasta que exista el agente (T4) la replanificación solo se loguea.
startReplanPoller({
  pool,
  intervalMs: 5_000,
  handle: async (customerId, reason) => console.log(`Replanificación pendiente de agente: cliente ${customerId} (${reason})`),
});
