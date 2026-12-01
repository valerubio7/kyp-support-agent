import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import type { RoutePlugin } from '../platform/http.js';

const bunPassword = (globalThis as unknown as { Bun: { password: { verify(p: string, h: string): Promise<boolean>; hash(p: string, o: { algorithm: 'argon2id' }): Promise<string> } } }).Bun.password;


export type PanelAuthOptions = {
  passwordHash: string;
  sessionSecret: string;
  /** Solo desarrollo local por http: omite `Secure` en la cookie. */
  insecureCookie?: boolean;
  now?: () => number;
};

const COOKIE = 'kyp_session';
const SESSION_MS = 12 * 3600_000;
const MAX_FAILS = 5;
const WINDOW_MS = 15 * 60_000;

const page = (title: string, body: string) =>
  `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head><body><main>${body}</main></body></html>`;

const loginPage = (error = '') =>
  page(
    'Ingresar',
    `<h1>Ingresar al panel</h1><form method="post" action="/login"><label for="password">Contraseña</label> <input id="password" name="password" type="password" autocomplete="current-password" autofocus required>${
      error ? `<p role="alert">${error}</p>` : ''
    }<button type="submit">Ingresar</button></form>`,
  );

const sign = (secret: string, payload: string) => createHmac('sha256', secret).update(payload).digest('base64url');

export function panelAuth({ passwordHash, sessionSecret, insecureCookie = false, now = Date.now }: PanelAuthOptions) {
  if (sessionSecret.length < 32) throw new Error('panelAuth: SESSION_SECRET demasiado corto');

  const makeCookie = (value: string, maxAgeS: number) =>
    `${COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeS}${insecureCookie ? '' : '; Secure'}`;

  function validSession(header: string | undefined): boolean {
    const raw = header?.split(';').map((p) => p.trim()).find((p) => p.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
    const parts = raw?.split('.');
    if (!parts || parts.length !== 2) return false;
    const [payload, sig] = parts as [string, string];
    const expected = Buffer.from(sign(sessionSecret, payload));
    const got = Buffer.from(sig);
    if (got.length !== expected.length || !timingSafeEqual(got, expected)) return false;
    try {
      const { exp } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      return typeof exp === 'number' && exp > now();
    } catch {
      return false;
    }
  }

  /** preHandler: sin sesión válida, `/api/...` → 401 JSON y el resto → redirect a /login. */
  const requireSession: preHandlerAsyncHookHandler = async (req, reply) => {
    if (validSession(req.headers.cookie)) return;
    if (req.url.startsWith('/api/')) return reply.code(401).send({ ok: false, error: 'unauthorized' });
    return reply.redirect('/login');
  };

  /** preHandler CSRF para POST con estado: exige mismo origen (Sec-Fetch-Site u Origin == Host). */
  const requireSameOrigin: preHandlerAsyncHookHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    const site = req.headers['sec-fetch-site'];
    const origin = req.headers.origin;
    let ok = false;
    if (typeof site === 'string') ok = site === 'same-origin';
    else if (typeof origin === 'string') {
      try {
        ok = new URL(origin).host === req.headers.host;
      } catch {}
    }
    if (!ok) return reply.code(403).send({ ok: false, error: 'forbidden' });
  };

  // shortcut: contador en memoria y por proceso (se reinicia al reiniciar y no se comparte entre réplicas); pasar a Postgres/Redis si hay más de una instancia.
  const fails = new Map<string, { n: number; since: number }>();

  const plugin: RoutePlugin = async (scope) => {
    scope.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) =>
      done(null, Object.fromEntries(new URLSearchParams(body as string))),
    );

    scope.get('/login', async (_req, reply) => reply.type('text/html; charset=utf-8').send(loginPage()));

    scope.post('/login', async (req, reply) => {
      const html = (code: number, msg: string) => reply.code(code).type('text/html; charset=utf-8').send(loginPage(msg));
      const t = now();
      let rec = fails.get(req.ip);
      if (rec && t - rec.since >= WINDOW_MS) fails.delete(req.ip), (rec = undefined);
      if (rec && rec.n >= MAX_FAILS) return html(429, 'Demasiados intentos. Probá de nuevo más tarde.');
      // Se reserva el intento antes del await: pedidos simultáneos no pueden leer todos el mismo contador.
      fails.set(req.ip, { n: (rec?.n ?? 0) + 1, since: rec?.since ?? t });
      const password = (req.body as { password?: unknown } | undefined)?.password;
      if (typeof password === 'string' && password && (await bunPassword.verify(password, passwordHash).catch(() => false))) {
        fails.delete(req.ip);
        const payload = Buffer.from(JSON.stringify({ iat: t, exp: t + SESSION_MS })).toString('base64url');
        return reply.header('set-cookie', makeCookie(`${payload}.${sign(sessionSecret, payload)}`, SESSION_MS / 1000)).redirect('/');
      }
      return html(401, 'Contraseña incorrecta.');
    });

    scope.post('/logout', { preHandler: requireSameOrigin }, async (_req, reply) =>
      reply.header('set-cookie', makeCookie('', 0)).redirect('/login'),
    );

    // Placeholder: la bandeja la reemplaza en T4.
    scope.get('/', { preHandler: requireSession }, async (_req, reply) =>
      reply.type('text/html; charset=utf-8').send(page('Panel', '<h1>Panel</h1><form method="post" action="/logout"><button type="submit">Salir</button></form>')),
    );
  };

  return { plugin, requireSession, requireSameOrigin };
}

export type PanelAuth = ReturnType<typeof panelAuth>;
