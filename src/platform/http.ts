import Fastify, { type FastifyPluginAsync } from 'fastify';
import type pg from 'pg';

/** Cada módulo aporta sus rutas como un plugin de Fastify (encapsulado). */
export type RoutePlugin = FastifyPluginAsync;

export function buildServer({ pool, routes = [], trustProxy = false }: { pool: pg.Pool; routes?: RoutePlugin[]; trustProxy?: boolean }) {
  // Solo el último salto (el proxy de Dokploy): lo que el cliente ponga antes en X-Forwarded-For no se cree.
  const app = Fastify({ logger: false, trustProxy: trustProxy ? (_addr: string, hop: number) => hop === 0 : false });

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
