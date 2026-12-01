import { describe, expect, it } from 'bun:test';
import type pg from 'pg';
import { buildServer } from '../../src/platform/http.js';
import { panelAuth } from '../../src/web/auth.js';
import { buildEdits, dayLabel, editLines, editableFields, matchesQuery, money, queue, stepView, type Step } from '../../src/web/client/format.js';
import { panelPage } from '../../src/web/page.js';

async function boot() {
  const auth = panelAuth({ passwordHash: await Bun.password.hash('pw', { algorithm: 'bcrypt', cost: 4 }), sessionSecret: 's'.repeat(40) });
  const app = buildServer({ pool: { query: async () => ({}) } as unknown as pg.Pool, routes: [auth.plugin, panelPage(auth)] });
  const login = await app.inject({ method: 'POST', url: '/login', headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: 'password=pw' });
  return { app, cookie: String(login.headers['set-cookie']).split(';')[0]! };
}

describe('página y assets', () => {
  it('GET / y /historial sin sesión redirigen a /login; con sesión devuelven el shell de la maqueta en español', async () => {
    const { app, cookie } = await boot();
    for (const u of ['/', '/historial']) expect([(await app.inject(u)).statusCode, (await app.inject(u)).headers.location]).toEqual([302, '/login']);
    const ok = await app.inject({ url: '/', headers: { cookie } });
    expect(ok.statusCode).toBe(200);
    for (const t of ['Modo prueba: aprobar no envía nada', 'type="module" src="/assets/app.js"', '/assets/app.css', 'Inicio', 'Historial', 'Cerrar sesión', 'id="theme"', 'Saltar al contenido']) expect(ok.body).toContain(t);
    // Pantallas de la maqueta sin backend: no aparecen en la navegación.
    for (const t of ['Pedirle al agente', 'Configuración', 'Personalidad', 'Reglas del negocio', 'Conexiones']) expect(ok.body).not.toContain(t);
    const h = await app.inject({ url: '/historial', headers: { cookie } });
    expect([h.statusCode, h.body.includes('<h1>Historial</h1>'), h.body.includes('aria-current="page"')]).toEqual([200, true, true]);
  });

  it('los assets exigen sesión y, con sesión, el JS se empaqueta y el CSS sale', async () => {
    const { app, cookie } = await boot();
    for (const u of ['/assets/app.js', '/assets/app.css']) expect((await app.inject(u)).statusCode).toBe(302);
    const js = await app.inject({ url: '/assets/app.js', headers: { cookie } });
    expect([js.statusCode, js.headers['content-type']]).toEqual([200, 'text/javascript; charset=utf-8']);
    expect(js.body).toContain('/api/inbox');
    expect(js.body).toContain('/api/history');
    expect(js.body).not.toContain('import{'); // empaquetado en un solo archivo
    const css = await app.inject({ url: '/assets/app.css', headers: { cookie } });
    expect([css.statusCode, css.headers['content-type']]).toEqual([200, 'text/css; charset=utf-8']);
    expect(css.body).toContain('prefers-reduced-motion');
    expect(css.body).toContain('[data-theme=dark]'); // tema oscuro
  });

  it('tipografías locales: Inter y Fraunces salen de /assets/fonts sin sesión, el resto es 404, y no hay URLs externas', async () => {
    const { app, cookie } = await boot();
    for (const n of ['inter-400.woff2', 'inter-700.woff2', 'fraunces-500.woff2', 'fraunces-600.woff2']) {
      const r = await app.inject(`/assets/fonts/${n}`);
      expect([r.statusCode, r.headers['content-type']]).toEqual([200, 'font/woff2']);
      expect(r.rawPayload.subarray(0, 4).toString()).toBe('wOF2');
    }
    for (const n of ['inter-300.woff2', '..%2Fpackage.json', 'x']) expect((await app.inject(`/assets/fonts/${n}`)).statusCode).toBe(404);
    const css = (await app.inject({ url: '/assets/app.css', headers: { cookie } })).body;
    const login = (await app.inject('/login')).body;
    for (const body of [css, login, (await app.inject({ url: '/', headers: { cookie } })).body]) expect(body).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
    expect(css).toContain('font-family:Inter');
    expect(css).toContain('font-family:Fraunces');
    expect(login).toContain('/assets/fonts/inter-400.woff2'); // el login también usa las fuentes locales
  });

  it('el login es el de la maqueta con solo la contraseña y el mismo contrato POST /login', async () => {
    const { app } = await boot();
    const b = (await app.inject('/login')).body;
    expect(b).toContain('method="post" action="/login"');
    expect(b.match(/<input /g)).toHaveLength(1);
    for (const t of ['name="password"', 'type="password"', 'autocomplete="current-password"', '<label for="password">Contraseña</label>', 'ATENCIÓN AL PÚBLICO', 'prefers-reduced-motion']) expect(b).toContain(t);
    expect(b).not.toContain('Usuario');
  });
});

const step = (o: Partial<Step>): Step => ({ id: 1, type: 'manual', action: null, payload: {}, status: 'proposed', in_current_segment: true, ...o });

describe('cliente: funciones puras', () => {
  it('money y propuesta en español llano', () => {
    expect(money(120000)).toBe('$120.000');
    expect(money(-15000)).toBe('-$15.000');
    expect(stepView(step({ action: 'register_payment', payload: { amount: 120000, account: 'GALICIA K Y P', operation_number: '8841' } }))).toEqual({ title: 'Registrar pago de $120.000', detail: 'Cuenta GALICIA K Y P · op. 8841' });
    expect(stepView(step({ action: 'dispatch', payload: { group_id: 'G1947' } }))?.title).toBe('Pasar el pedido G1947 a despacho');
    expect(stepView(step({ type: 'customer_message', payload: { text: 'Hola' } }))?.title).toBe('Responderle');
    expect(stepView(step({ type: 'panel_question', payload: {} }))).toBeNull();
    for (const s of [step({ action: 'team_task', payload: { description: 'x' } }), step({ type: 'backoffice_change', action: 'create_ticket', payload: { ticket_type: 'a', summary: 'b' } })]) {
      const v = stepView(s)!;
      expect(v.title + v.detail).not.toMatch(/team_task|create_ticket|panel_question|tramo/);
    }
  });

  it('buildEdits manda solo lo que cambió y solo campos de la lista blanca', () => {
    const steps = [step({ id: 5, action: 'register_payment', payload: { amount: 1000, account: 'MP' } }), step({ id: 6, type: 'customer_message', payload: { text: 'Hola' } })];
    expect(buildEdits(steps, { '5.amount': '1500', '5.account': 'MP', '5.operation_number': '', '6.text': 'Hola' })).toEqual({ edits: { '5': { amount: 1500 } }, error: null });
    expect(buildEdits(steps, { '6.text': ' Chau ', '5.id': '9' })).toEqual({ edits: { '6': { text: 'Chau' } }, error: null });
    expect(editableFields(step({ action: 'update_shipping' }))).toEqual([]);
  });

  it('buildEdits rechaza un monto vacío o no numérico en vez de mandar 0 o NaN', () => {
    const steps = [step({ id: 5, action: 'register_payment', payload: { amount: 1000, account: 'MP' } })];
    for (const bad of ['', '  ', 'abc', '12abc', 'Infinity']) {
      const r = buildEdits(steps, { '5.amount': bad });
      expect(r.edits).toEqual({});
      expect(r.error).toBe('Monto: escribí un número válido.');
    }
    expect(buildEdits(steps, { '5.amount': '1.500,5' }).error).toBe('Monto: escribí un número válido.');
    expect(buildEdits(steps, { '5.amount': '1500,5' })).toEqual({ edits: { '5': { amount: 1500.5 } }, error: null });
  });

  it('la cola salta lo aprobado y lo ya atendido con esa versión del plan', () => {
    const items = [1, 2, 3, 4].map((i) => ({ case_id: i, status: 'to_review', plan_version: 1, approved: i === 2 }));
    expect(queue(items, { 1: 1 }).map((i) => i.case_id)).toEqual([3, 4]);
    expect(queue(items, { 1: 0 }).map((i) => i.case_id)).toEqual([1, 3, 4]); // plan nuevo: vuelve
  });

  it('historial: etiquetas de día, líneas de lo editado y búsqueda sin acentos', () => {
    expect(dayLabel('2026-11-21', '2026-11-21')).toBe('Hoy · sábado 21 de noviembre');
    expect(dayLabel('2026-11-20', '2026-11-21')).toBe('Ayer · viernes 20 de noviembre');
    expect(dayLabel('2026-11-18', '2026-11-21')).toBe('Miércoles 18 de noviembre');
    expect(editLines([{ type: 'backoffice_change', action: 'register_payment', amount: 1000, account: 'MP' }], [{ type: 'backoffice_change', action: 'register_payment', amount: 1500, account: 'MP' }])).toEqual(['Monto: $1.000 → $1.500']);
    expect(matchesQuery('maria', 'María Pérez', '549*******456')).toBe(true);
    expect(matchesQuery('456', 'Ana', '549*******456')).toBe(true);
    expect(matchesQuery('zzz', 'Ana', null)).toBe(false);
  });
});
