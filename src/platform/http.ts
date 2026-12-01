import Fastify, { type FastifyPluginAsync } from 'fastify';
import type pg from 'pg';

/** Cada módulo aporta sus rutas como un plugin de Fastify (encapsulado). */
export type RoutePlugin = FastifyPluginAsync;

export function buildServer({ pool, routes = [], trustProxy = false }: { pool: pg.Pool; routes?: RoutePlugin[]; trustProxy?: boolean }) {
  const app = Fastify({ logger: false, trustProxy });

  app.get('/health', async (_req, reply) => {
    try {
      await pool.query('SELECT 1');
      return { ok: true };
    } catch {
      return reply.code(503).send({ ok: false });
    }
  });

  for (const route of routes) app.register(route);
  return app;
}
