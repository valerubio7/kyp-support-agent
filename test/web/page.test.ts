import { describe, expect, it } from 'bun:test';
import type pg from 'pg';
import { buildServer } from '../../src/platform/http.js';
import { panelAuth } from '../../src/web/auth.js';
import { buildEdits, editableFields, keyAction, money, proposalText, queue, type Step } from '../../src/web/client/format.js';
import { panelPage } from '../../src/web/page.js';

async function boot() {
  const auth = panelAuth({ passwordHash: await Bun.password.hash('pw', { algorithm: 'bcrypt', cost: 4 }), sessionSecret: 's'.repeat(40) });
  const app = buildServer({ pool: { query: async () => ({}) } as unknown as pg.Pool, routes: [auth.plugin, panelPage(auth)] });
  const login = await app.inject({ method: 'POST', url: '/login', headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: 'password=pw' });
  return { app, cookie: String(login.headers['set-cookie']).split(';')[0]! };
}

describe('página y assets', () => {
  it('GET / sin sesión redirige a /login; con sesión devuelve el shell en español', async () => {
    const { app, cookie } = await boot();
    const anon = await app.inject('/');
    expect([anon.statusCode, anon.headers.location]).toEqual([302, '/login']);
    const ok = await app.inject({ url: '/', headers: { cookie } });
    expect(ok.statusCode).toBe(200);
    for (const t of ['Modo prueba: aprobar no envía nada', 'Oscuro', 'type="module" src="/assets/app.js"', '/assets/app.css', 'id="drawer"']) expect(ok.body).toContain(t);
  });

  it('los assets exigen sesión y, con sesión, el JS se empaqueta y el CSS sale', async () => {
    const { app, cookie } = await boot();
    for (const u of ['/assets/app.js', '/assets/app.css']) expect((await app.inject(u)).statusCode).toBe(302);
    const js = await app.inject({ url: '/assets/app.js', headers: { cookie } });
    expect([js.statusCode, js.headers['content-type']]).toEqual([200, 'text/javascript; charset=utf-8']);
    expect(js.body).toContain('/api/inbox');
    expect(js.body).not.toContain('import{'); // empaquetado en un solo archivo
    const css = await app.inject({ url: '/assets/app.css', headers: { cookie } });
    expect([css.statusCode, css.headers['content-type']]).toEqual([200, 'text/css; charset=utf-8']);
    expect(css.body).toContain('prefers-reduced-motion');
  });
});

const step = (o: Partial<Step>): Step => ({ id: 1, type: 'manual', action: null, payload: {}, status: 'proposed', in_current_segment: true, ...o });

describe('cliente: funciones puras', () => {
  it('money y propuesta en español llano', () => {
    expect(money(120000)).toBe('$120.000');
    expect(money(-15000)).toBe('-$15.000');
    expect(proposalText(step({ action: 'register_payment', payload: { amount: 120000, account: 'GALICIA K Y P' } }))).toBe('Registrar pago de $120.000 en GALICIA K Y P');
    expect(proposalText(step({ action: 'dispatch', payload: { group_id: 'G1947' } }))).toBe('Despachar la bolsa G1947');
    expect(proposalText(step({ type: 'customer_message', payload: { text: 'Hola' } }))).toBeNull();
    for (const s of [step({ action: 'team_task', payload: { description: 'x' } }), step({ type: 'backoffice_change', action: 'create_ticket', payload: { ticket_type: 'a', summary: 'b' } })])
      expect(proposalText(s)).not.toMatch(/team_task|create_ticket|panel_question|tramo/);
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

  it('teclado: atajos, escribiendo no, drawer solo Esc', () => {
    const ctx = { drawerOpen: false, mode: 'view' as const, typing: false };
    const k = (key: string, c = ctx, extra = {}) => keyAction({ key, ...extra }, c);
    expect([k('a'), k('C'), k('d'), k('v'), k('ArrowLeft'), k('ArrowRight'), k('x')]).toEqual(['approve', 'edit', 'later', 'conversation', 'prev', 'next', null]);
    expect(k('a', { ...ctx, typing: true })).toBeNull();
    expect(k('a', ctx, { ctrlKey: true })).toBeNull();
    expect(k('Escape', { ...ctx, mode: 'edit' })).toBe('cancel');
    expect(k('a', { ...ctx, mode: 'edit' })).toBeNull();
    expect([k('Escape', { ...ctx, drawerOpen: true }), k('a', { ...ctx, drawerOpen: true })]).toEqual(['close', null]);
  });
});
