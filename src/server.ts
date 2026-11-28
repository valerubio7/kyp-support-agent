import { createHmac, timingSafeEqual } from 'node:crypto';
import Fastify from 'fastify';
import type pg from 'pg';
import { ingestMessage, type WahaMessage } from './ingest.js';
import type { Waha } from './waha.js';

export function hmacValid(raw: Buffer, key: string, header: unknown): boolean {
  // Exactamente 128 dígitos hex: Buffer.from(...,'hex') ignora en silencio lo que sobra.
  if (typeof header !== 'string' || !/^[0-9a-f]{128}$/i.test(header) || !Buffer.isBuffer(raw)) return false;
  const expected = createHmac('sha512', key).update(raw).digest();
  const got = Buffer.from(header, 'hex');
  return got.length === expected.length && timingSafeEqual(got, expected);
}

export function buildServer({ pool, hmacKey, waha, mediaDir }: { pool: pg.Pool; hmacKey?: string; waha?: Waha; mediaDir?: string }) {
  const app = Fastify({ logger: false });

  app.get('/health', async (_req, reply) => {
    try {
      await pool.query('SELECT 1');
      return { ok: true };
    } catch {
      return reply.code(503).send({ ok: false });
    }
  });

  if (hmacKey && waha) {
    // Plugin encapsulado: el parser de cuerpo crudo solo vale para esta ruta.
    app.register(async (scope) => {
      // Solo application/json y sin los parsers heredados (text/plain llegaría ya decodificado) → el resto da 415.
      scope.removeAllContentTypeParsers();
      scope.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));
      scope.post('/webhooks/waha', async (req, reply) => {
        const raw = req.body as Buffer;
        if (!hmacValid(raw, hmacKey, req.headers['x-webhook-hmac'])) return reply.code(401).send({ ok: false });
        let body: { event?: string; session?: string; payload?: WahaMessage };
        try {
          body = JSON.parse(raw.toString('utf8'));
        } catch {
          return reply.code(400).send({ ok: false });
        }
        if (!body || typeof body !== 'object') return reply.code(400).send({ ok: false });
        if (body.event !== 'message.any') return { ok: true };
        const p = body.payload;
        if (!p || typeof p.id !== 'string' || typeof p.from !== 'string' || typeof p.to !== 'string' || typeof p.timestamp !== 'number')
          return reply.code(400).send({ ok: false });
        await ingestMessage({ pool, waha, mediaDir }, { ...(p as WahaMessage), session: body.session ?? 'default' });
        return { ok: true };
      });
    });
  }

  return app;
}
