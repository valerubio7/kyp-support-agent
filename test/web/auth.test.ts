import type pg from 'pg';
import { beforeAll, describe, expect, it } from 'bun:test';
import { createHmac } from 'node:crypto';
import { buildServer } from '../../src/platform/http.js';
import { panelAuth } from '../../src/web/auth.js';
import { panelPage } from '../../src/web/page.js';

const SECRET = 'x'.repeat(40);
let hash: string;
beforeAll(async () => {
  hash = await Bun.password.hash('correcta', { algorithm: 'bcrypt', cost: 4 });
});

const stubPool = { query: async () => ({}) } as unknown as pg.Pool;
let clock = 1_700_000_000_000;
function server(o: { secret?: string; insecure?: boolean; trustProxy?: boolean } = {}) {
  const auth = panelAuth({ passwordHash: hash, sessionSecret: o.secret ?? SECRET, insecureCookie: o.insecure, now: () => clock });
  return buildServer({ pool: stubPool, routes: [auth.plugin, panelPage(auth)], trustProxy: o.trustProxy });
}
const form = { 'content-type': 'application/x-www-form-urlencoded' };
const login = (app: ReturnType<typeof server>, password: string, ip = '10.0.0.1') =>
  app.inject({ method: 'POST', url: '/login', headers: form, payload: `password=${encodeURIComponent(password)}`, remoteAddress: ip });
const cookieOf = (res: { headers: Record<string, unknown> }) => String(res.headers['set-cookie']).split(';')[0]!;
async function goodCookie(app: ReturnType<typeof server>) {
  return cookieOf(await login(app, 'correcta'));
}

describe('panel auth (S1)', () => {
  it('GET /login: formulario HTML en español', async () => {
    const res = await server().inject('/login');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body).toContain('<form method="post" action="/login"');
    expect(res.body).toContain('<label for="password">Contraseña</label>');
  });

  it('contraseña incorrecta: 401 genérico y sin cookie', async () => {
    const res = await login(server(), 'mala');
    expect(res.statusCode).toBe(401);
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(res.body).toContain('Contraseña incorrecta');
  });

  it('contraseña correcta: cookie con flags y redirect a /', async () => {
    const res = await login(server(), 'correcta');
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/');
    const c = String(res.headers['set-cookie']);
    expect(c).toMatch(/^kyp_session=/);
    for (const f of ['HttpOnly', 'SameSite=Lax', 'Path=/', 'Secure', 'Max-Age=43200']) expect(c).toContain(f);
  });

  it('PANEL_INSECURE_COOKIE: sin Secure', async () => {
    const c = String((await login(server({ insecure: true }), 'correcta')).headers['set-cookie']);
    expect(c).not.toContain('Secure');
    expect(c).toContain('HttpOnly');
  });

  it('GET / sin cookie → 302 /login; con cookie válida → 200', async () => {
    const app = server();
    const anon = await app.inject('/');
    expect(anon.statusCode).toBe(302);
    expect(anon.headers.location).toBe('/login');
    const ok = await app.inject({ url: '/', headers: { cookie: await goodCookie(app) } });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toContain('Panel de atención K y P'); // copy nueva del shell (S7); antes buscaba la marca "Atención"
  });

  it('cookie manipulada, mal formada, vencida o firmada con otro secreto → rechazada', async () => {
    const app = server();
    const good = await goodCookie(app);
    const [name, val] = good.split('=') as [string, string];
    const [payload, sig] = val.split('.') as [string, string];
    const forged = Buffer.from(JSON.stringify({ iat: clock, exp: clock + 9e9 })).toString('base64url');
    const other = await goodCookie(server({ secret: 'y'.repeat(40) }));
    const bad = [`${name}=${forged}.${sig}`, `${name}=${payload}.${sig.slice(0, -2)}AA`, `${name}=basura`, `${name}=`, other, `${name}=a.b.c`];
    for (const cookie of bad) {
      const res = await app.inject({ url: '/', headers: { cookie } });
      expect(res.statusCode).toBe(302);
    }
    clock += 12 * 3600_000 + 1;
    expect((await app.inject({ url: '/', headers: { cookie: good } })).statusCode).toBe(302);
    clock -= 12 * 3600_000 + 1;
  });

  it('exp firmado en el pasado también se rechaza (firma válida)', async () => {
    const app = server();
    const p = Buffer.from(JSON.stringify({ iat: clock - 100, exp: clock - 1 })).toString('base64url');
    const sig = createHmac('sha256', SECRET).update(p).digest('base64url');
    const res = await app.inject({ url: '/', headers: { cookie: `kyp_session=${p}.${sig}` } });
    expect(res.statusCode).toBe(302);
  });

  it('/api/x sin sesión → 401 JSON', async () => {
    const auth = panelAuth({ passwordHash: hash, sessionSecret: SECRET, now: () => clock });
    const app = buildServer({
      pool: stubPool,
      routes: [auth.plugin, async (s) => { s.get('/api/x', { preHandler: auth.requireSession }, async () => ({ ok: true })); }],
    });
    const res = await app.inject('/api/x');
    expect(res.statusCode).toBe(401);
    expect(res.headers['content-type']).toContain('application/json');
    expect(res.json()).toEqual({ ok: false, error: 'unauthorized' });
    const ok = await app.inject({ url: '/api/x', headers: { cookie: cookieOf(await login(buildServer({ pool: stubPool, routes: [auth.plugin, panelPage(auth)] }), 'correcta')) } });
    expect(ok.statusCode).toBe(200);
  });

  it('el 6.º login fallido de la misma IP → 429; otra IP no se ve afectada; el éxito no queda bloqueado antes', async () => {
    const app = server();
    for (let i = 0; i < 5; i++) expect((await login(app, 'mala', '10.0.0.9')).statusCode).toBe(401);
    const blocked = await login(app, 'correcta', '10.0.0.9');
    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers['set-cookie']).toBeUndefined();
    expect((await login(app, 'correcta', '10.0.0.10')).statusCode).toBe(302);
    clock += 15 * 60_000 + 1;
    expect((await login(app, 'correcta', '10.0.0.9')).statusCode).toBe(302);
  });

  it('intentos simultáneos de la misma IP no saltean el límite: de 20 en paralelo, a lo sumo 5 llegan a verificar la contraseña', async () => {
    const app = server();
    const res = await Promise.all(Array.from({ length: 20 }, () => login(app, 'mala', '10.0.0.77')));
    expect(res.filter((r) => r.statusCode === 401)).toHaveLength(5);
    expect(res.filter((r) => r.statusCode === 429)).toHaveLength(15);
    expect((await login(app, 'correcta', '10.0.0.77')).statusCode).toBe(429);
  });

  it('X-Forwarded-For no evade el límite', async () => {
    const app = server();
    for (let i = 0; i < 5; i++)
      await app.inject({ method: 'POST', url: '/login', headers: { ...form, 'x-forwarded-for': `9.9.9.${i}` }, payload: 'password=mala', remoteAddress: '10.0.0.30' });
    const r = await app.inject({ method: 'POST', url: '/login', headers: { ...form, 'x-forwarded-for': '1.1.1.1' }, payload: 'password=correcta', remoteAddress: '10.0.0.30' });
    expect(r.statusCode).toBe(429);
  });

  it('con trustProxy, un X-Forwarded-For inventado por el cliente no da un contador nuevo (solo cuenta el salto del proxy)', async () => {
    const app = server({ trustProxy: true });
    for (let i = 0; i < 5; i++)
      await app.inject({ method: 'POST', url: '/login', headers: { ...form, 'x-forwarded-for': `6.6.6.${i}, 8.8.4.4` }, payload: 'password=mala', remoteAddress: '10.0.0.50' });
    const r = await app.inject({ method: 'POST', url: '/login', headers: { ...form, 'x-forwarded-for': '7.7.7.7, 8.8.4.4' }, payload: 'password=correcta', remoteAddress: '10.0.0.50' });
    expect(r.statusCode).toBe(429);
  });

  it('con trustProxy el límite se cuenta por el cliente de X-Forwarded-For, no por el proxy', async () => {
    const app = server({ trustProxy: true });
    const xff = (ip: string, password: string) =>
      app.inject({ method: 'POST', url: '/login', headers: { ...form, 'x-forwarded-for': ip }, payload: `password=${password}`, remoteAddress: '10.0.0.31' });
    for (let i = 0; i < 5; i++) expect((await xff('7.7.7.7', 'mala')).statusCode).toBe(401);
    expect((await xff('7.7.7.7', 'correcta')).statusCode).toBe(429);
    expect((await xff('8.8.8.8', 'correcta')).statusCode).toBe(302);
  });

  it('cookie con exp no numérico, ausente o payload que no es objeto → rechazada', async () => {
    const app = server();
    for (const body of [{ exp: String(clock + 1e6) }, { iat: clock }, [1], null]) {
      const p = Buffer.from(JSON.stringify(body)).toString('base64url');
      const sig = createHmac('sha256', SECRET).update(p).digest('base64url');
      expect((await app.inject({ url: '/', headers: { cookie: `kyp_session=${p}.${sig}` } })).statusCode).toBe(302);
    }
  });

  it('el login emite una cookie nueva aunque llegue una (sin fijación de sesión)', async () => {
    const app = server();
    const old = await goodCookie(app);
    clock += 1000;
    const res = await app.inject({ method: 'POST', url: '/login', headers: { ...form, cookie: old }, payload: 'password=correcta', remoteAddress: '10.0.0.40' });
    expect(cookieOf(res)).not.toBe(old);
  });

  it('POST /logout: mismo origen limpia la cookie; cross-origin → 403 y la sesión sigue', async () => {
    const app = server();
    const cookie = await goodCookie(app);
    const cross = await app.inject({ method: 'POST', url: '/logout', headers: { cookie, origin: 'https://evil.example', host: 'panel.example' } });
    expect(cross.statusCode).toBe(403);
    expect(cross.headers['set-cookie']).toBeUndefined();
    const sfs = await app.inject({ method: 'POST', url: '/logout', headers: { cookie, 'sec-fetch-site': 'cross-site' } });
    expect(sfs.statusCode).toBe(403);
    const none = await app.inject({ method: 'POST', url: '/logout', headers: { cookie } });
    expect(none.statusCode).toBe(403);
    const ok = await app.inject({ method: 'POST', url: '/logout', headers: { cookie, origin: 'https://panel.example', host: 'panel.example' } });
    expect(ok.statusCode).toBe(302);
    expect(ok.headers.location).toBe('/login');
    expect(String(ok.headers['set-cookie'])).toMatch(/kyp_session=;.*Max-Age=0/);
  });

  it('/health queda público', async () => {
    const res = await server().inject('/health');
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('{"ok":true}');
  });
});
