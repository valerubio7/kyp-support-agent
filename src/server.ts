import Fastify from 'fastify';
import type pg from 'pg';

export function buildServer({ pool }: { pool: pg.Pool }) {
  const app = Fastify({ logger: false });

  app.get('/health', async (_req, reply) => {
    try {
      await pool.query('SELECT 1');
      return { ok: true };
    } catch {
      return reply.code(503).send({ ok: false });
    }
  });

  return app;
}
