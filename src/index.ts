import { createDeepSeek } from './agent/deepseek/client.js';
import { makeReplanHandler } from './agent/turn.js';
import { createPampaServers } from './backoffice/pampaservers/client.js';
import { scheduleReplan, startReplanPoller } from './cases/queue.js';
import { catchUpWithRetry } from './conversations/catchup.js';
import { ingestMessage } from './conversations/ingest.js';
import { createWaha } from './messaging/waha/client.js';
import { wahaWebhook } from './messaging/waha/webhook.js';
import { loadConfig } from './platform/config.js';
import { createPool } from './platform/db.js';
import { buildServer } from './platform/http.js';
import { runMigrations } from './platform/migrate.js';
import { panelApi } from './web/api.js';
import { panelAuth } from './web/auth.js';
import { panelPage } from './web/page.js';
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
const backoffice = createPampaServers({ url: config.PAMPASERVERS_URL, apiKey: config.PAMPASERVERS_API_KEY });
const auth = panelAuth({ passwordHash: config.PANEL_PASSWORD_HASH, sessionSecret: config.SESSION_SECRET, insecureCookie: config.PANEL_INSECURE_COOKIE });
const app = buildServer({
  pool,
  trustProxy: config.TRUST_PROXY,
  routes: [
    auth.plugin,
    panelPage(auth),
    panelApi({ pool, backoffice, mediaDir: config.MEDIA_DIR, requireSession: auth.requireSession, requireSameOrigin: auth.requireSameOrigin }),
    wahaWebhook({ hmacKey: config.WAHA_HMAC_KEY, resolveLid: waha.resolveLid, onMessage: (m) => ingestMessage(deps, m) }),
  ],
});
await app.listen({ port: config.PORT, host: '0.0.0.0' });
console.log(`Escuchando en :${config.PORT}`);
// Sin await: los webhooks entran mientras se pone al día; catchUpWithRetry no lanza.
void catchUpWithRetry(deps);
// Cada replanificación vencida corre un turno del agente en sombra: propone un plan y lo guarda; no ejecuta ni envía nada.
startReplanPoller({
  pool,
  intervalMs: 5_000,
  handle: makeReplanHandler({
    pool,
    model: createDeepSeek({ apiKey: config.DEEPSEEK_API_KEY, model: config.DEEPSEEK_MODEL }),
    backoffice,
    voicePath: new URL('../config/voice.md', import.meta.url).pathname,
  }),
});
