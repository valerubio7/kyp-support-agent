import { loadConfig } from './config.js';
import { catchUp } from './catchup.js';
import { createPool } from './db.js';
import { runMigrations } from './migrate.js';
import { buildServer } from './server.js';
import { createWaha } from './waha.js';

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

const waha = createWaha({ url: config.WAHA_URL, apiKey: config.WAHA_API_KEY, mediaMaxBytes: config.MEDIA_MAX_BYTES });
const app = buildServer({ pool, hmacKey: config.WAHA_HMAC_KEY, waha, mediaDir: config.MEDIA_DIR });
await app.listen({ port: config.PORT, host: '0.0.0.0' });
console.log(`Escuchando en :${config.PORT}`);
// Sin await: los webhooks entran mientras se pone al día; catchUp no lanza.
void catchUp({ pool, waha, mediaDir: config.MEDIA_DIR, session: config.WAHA_SESSION });
