import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import type { RoutePlugin } from '../platform/http.js';
import { fontFaceCss } from './fonts.js';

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

// Pantalla de ingreso de la maqueta (panel-atencion-kyp.html, "Main") sin el campo Usuario: hay una sola contraseña (S1).
// El CSS va en línea y las fuentes son públicas (/assets/fonts): la página de ingreso no puede pedir nada que exija sesión.
const loginCss = `${fontFaceCss}
*{box-sizing:border-box}body{margin:0}
.wrap{position:relative;overflow:hidden;min-height:100vh;padding:40px 20px;display:flex;align-items:center;justify-content:center;background:radial-gradient(900px 560px at 12% 0%,#4E3427 0%,transparent 62%),radial-gradient(760px 520px at 100% 100%,#6A3A28AA 0%,transparent 60%),#261C16;color:#2B2420;font:15px/1.5 Inter,system-ui,sans-serif}
.wrap:before{content:"K&P";position:absolute;left:-2vw;bottom:-9vw;font:600 34vw/1 Fraunces,Georgia,serif;letter-spacing:-.05em;color:#FFFFFF05;pointer-events:none;user-select:none}
form{position:relative;width:100%;max-width:400px;background:#FFFDF9;border-radius:30px;padding:44px 34px 36px;box-shadow:0 0 0 1px #FFFFFF1F,0 40px 80px -20px #0F0806B3,0 12px 28px #0F08064D;display:flex;flex-direction:column;gap:20px;animation:in .5s cubic-bezier(.2,.8,.2,1) both}
.brand{display:flex;flex-direction:column;align-items:center;gap:12px;margin-bottom:10px}
.logo{width:68px;height:68px;border-radius:34px;background:linear-gradient(145deg,#B64F31,#8C381F);color:#fff;display:grid;place-items:center;font:600 21px Fraunces,Georgia,serif;letter-spacing:-.02em;box-shadow:inset 0 0 0 1px #FFFFFF38,0 10px 22px -6px #A9472C99}
.brand span:last-child{font-weight:600;font-size:13px;color:#A9472C;letter-spacing:.08em}
.f{display:flex;flex-direction:column;gap:6px}
label{font-weight:600;font-size:13px;color:#5A4D42;padding-left:18px}
.pw{position:relative}
input{font:inherit;width:100%;min-height:52px;border:1px solid #D9CBB6;border-radius:26px;padding:12px 58px 12px 20px;background:#F7F2EA;color:#2B2420}
input.bad{border-color:#B3321F}
input:focus{outline:none;border-color:#C0583A;background:#fff;box-shadow:0 0 0 4px #C0583A33}
#eye{position:absolute;right:4px;top:4px;width:44px;height:44px;border:0;border-radius:22px;background:transparent;color:#A9472C;display:grid;place-items:center;cursor:pointer}
#eye:hover{background:#EBDDCB}
#eye:focus-visible,#go:focus-visible{outline:3px solid #C0583A;outline-offset:3px}
#eye svg+svg,#eye[aria-pressed=true] svg:first-child{display:none}#eye[aria-pressed=true] svg+svg{display:block}
[role=alert]{display:flex;align-items:center;gap:10px;background:#F8E1DB;color:#8A2A1C;border-radius:20px;padding:10px 16px;font-size:14px;font-weight:500;margin:0}
#go{font:600 16px/1 Inter,system-ui,sans-serif;letter-spacing:.02em;margin-top:2px;min-height:56px;border:0;border-radius:28px;padding:0 28px;background:linear-gradient(180deg,#B65034,#A9472C);color:#fff;display:flex;align-items:center;justify-content:center;gap:10px;box-shadow:inset 0 1px 0 #FFFFFF26,0 12px 24px -8px #A9472CCC;cursor:pointer;transition:filter .18s ease,box-shadow .18s ease,transform .18s ease}
#go:hover{filter:brightness(1.1);box-shadow:0 14px 28px #2B242055;transform:translateY(-1px)}
#go:active{transform:scale(.98);filter:brightness(.96)}
#go svg{transition:transform .18s ease}#go:hover svg{transform:translateX(4px)}
#go .sp{display:none;width:16px;height:16px;border-radius:8px;border:2px solid #FFFFFF55;border-top-color:#fff;animation:spin .8s linear infinite}
#go.ld{background:#8C6A5A;pointer-events:none}#go.ld svg{display:none}#go.ld .sp{display:block}
@keyframes spin{to{transform:rotate(360deg)}}@keyframes in{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
@media(prefers-reduced-motion:reduce){#go,#go svg{transition:none}#go .sp,form{animation:none}}`;

const loginJs = `(function(){var i=document.getElementById('password'),e=document.getElementById('eye'),b=document.getElementById('go');
e.onclick=function(){var s=i.type==='password';i.type=s?'text':'password';e.setAttribute('aria-pressed',String(s));e.setAttribute('aria-label',s?'Ocultar contraseña':'Mostrar contraseña')};
document.querySelector('form').addEventListener('submit',function(){b.classList.add('ld');b.firstElementChild.textContent='Ingresando…'})})()`;

const loginPage = (error = '') =>
  `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ingresar · Panel de atención K y P</title><style>${loginCss}</style></head><body><main class="wrap"><form method="post" action="/login"><div class="brand"><span class="logo" aria-hidden="true">K&amp;P</span><span>ATENCIÓN AL PÚBLICO</span></div><div class="f"><label for="password">Contraseña</label><div class="pw"><input id="password" name="password" type="password" autocomplete="current-password" autofocus required${
    error ? ' class="bad"' : ''
  }><button type="button" id="eye" aria-label="Mostrar contraseña" aria-pressed="false"><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7S2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/></svg><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c6 0 9.5 7 9.5 7a17 17 0 0 1-3.2 4.1M6.3 6.4A16.6 16.6 0 0 0 2.5 12s3.5 7 9.5 7a9.6 9.6 0 0 0 4.6-1.2"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg></button></div></div>${
    error
      ? `<p role="alert"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16.5v.5"/></svg><span>${error}</span></p>`
      : ''
  }<button type="submit" id="go"><span>Ingresar</span><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg><span class="sp" aria-hidden="true"></span></button></form></main><script>${loginJs}</script></body></html>`;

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
  };

  return { plugin, requireSession, requireSameOrigin };
}

export type PanelAuth = ReturnType<typeof panelAuth>;
