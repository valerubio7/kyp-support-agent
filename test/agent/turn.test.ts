import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { MAX_TOOL_ITERATIONS } from '../../src/agent/tools.js';
import { makeReplanHandler, runAgentTurn } from '../../src/agent/turn.js';
import { pollReplans, scheduleReplan } from '../../src/cases/queue.js';
import { runMigrations } from '../../src/platform/migrate.js';
import { freshPool } from '../helpers.js';
import { fakeBackoffice, scriptedModel } from './fakes.js';
import { addMessage } from './seed.js';

let pool: pg.Pool;
let dir: string;
let voicePath: string;
beforeAll(async () => {
  pool = await freshPool();
  await runMigrations(pool);
});
afterAll(() => pool.end());
beforeEach(async () => {
  await pool.query('TRUNCATE messages, customers, team_contacts, replan_queue RESTART IDENTITY CASCADE');
  await pool.query(`INSERT INTO customers (phone) VALUES ('5491111')`);
  dir = await mkdtemp(join(tmpdir(), 'kyp-turn-'));
  voicePath = join(dir, 'voice.md');
  await writeFile(voicePath, 'VOZ');
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const plan = (over: object = {}) =>
  JSON.stringify({
    wants_now: 'cobrar el pago',
    steps: [{ type: 'manual', action: 'register_payment', amount: 100, account: 'mp' }, { type: 'customer_message', text: 'listo!' }],
    panel_questions: [],
    ...over,
  });
const run = (model: ReturnType<typeof scriptedModel>, bo = fakeBackoffice()) => runAgentTurn({ pool, model, backoffice: bo, voicePath }, 1);
const rows = async (sql: string) => (await pool.query(sql)).rows;
const theCase = async () => (await rows('SELECT * FROM cases'))[0];
const lastUserText = (c: { messages: { role: string; content?: unknown }[] }) => JSON.stringify(c.messages.at(-1));

describe('turno del agente (S5)', () => {
  it('salida válida → plan v1 guardado, caso to_review, pasos propuestos (nada se ejecuta), disparado por el último mensaje', async () => {
    const mid = await addMessage(pool, 1, { body: 'cierro bolsa' });
    const model = scriptedModel([{ text: plan() }]);
    await run(model);
    const c = await theCase();
    expect(c.status).toBe('to_review');
    expect(c.pending_reason).toBeNull();
    const plans = await rows('SELECT * FROM plans');
    expect(plans).toHaveLength(1);
    expect(plans[0].version).toBe(1);
    expect(plans[0].wants_now).toBe('cobrar el pago');
    expect(plans[0].triggered_by_message_id).toBe(mid);
    expect(c.current_plan_id).toBe(plans[0].id);
    expect((await rows('SELECT type, status FROM steps ORDER BY position')).map((s) => `${s.type}:${s.status}`)).toEqual(['manual:proposed', 'customer_message:proposed']);
    expect(model.calls[0]!.tools.map((t) => t.name).sort()).toEqual(['get_agent_status', 'get_company_info', 'get_customer_profile', 'get_group', 'get_order', 'search_products']);
  });

  it('acepta el JSON dentro de un bloque ```json', async () => {
    await run(scriptedModel([{ text: '```json\n' + plan() + '\n```' }]));
    expect((await theCase()).status).toBe('to_review');
  });

  it('bucle de herramientas: ejecuta las lecturas y devuelve el resultado al modelo', async () => {
    const bo = fakeBackoffice();
    const model = scriptedModel([
      { toolCalls: [{ id: 'c1', name: 'get_order', args: { id: 'o1' } }, { id: 'c2', name: 'get_company_info', args: {} }] },
      { text: plan() },
    ]);
    await run(model, bo);
    expect(bo.calls.filter((c) => c === 'order' || c === 'companyInfo')).toEqual(['order', 'companyInfo']);
    const second = model.calls[1]!.messages;
    expect(second.slice(-3)).toEqual([
      { role: 'assistant', toolCalls: [{ id: 'c1', name: 'get_order', args: { id: 'o1' } }, { id: 'c2', name: 'get_company_info', args: {} }] },
      { role: 'tool', toolCallId: 'c1', content: expect.stringContaining('"paymentStatus":"parcial"') },
      { role: 'tool', toolCallId: 'c2', content: expect.stringContaining('K&P') },
    ]);
    expect((await theCase()).status).toBe('to_review');
  });

  it('herramienta desconocida: el modelo recibe el error y no se ejecuta nada', async () => {
    const bo = fakeBackoffice();
    const model = scriptedModel([{ toolCalls: [{ id: 'x', name: 'send_message', args: { text: 'hola' } }] }, { text: plan() }]);
    await run(model, bo);
    expect(bo.calls).toEqual(['findCustomerByPhone', 'customerProfile', 'agentStatus']); // solo el contexto
    expect(model.calls[1]!.messages.at(-1)).toEqual({ role: 'tool', toolCallId: 'x', content: expect.stringContaining('desconocida') });
    expect((await theCase()).status).toBe('to_review');
  });

  it(`tope de ${MAX_TOOL_ITERATIONS} vueltas de herramientas: el turno falla, caso needs_answer con motivo y sin plan`, async () => {
    const bo = fakeBackoffice();
    const loop = { toolCalls: [{ id: 'c', name: 'get_company_info', args: {} }] };
    const model = scriptedModel(Array.from({ length: 20 }, () => loop));
    await run(model, bo);
    expect(bo.calls.filter((c) => c === 'companyInfo')).toHaveLength(MAX_TOOL_ITERATIONS);
    expect(model.calls).toHaveLength(MAX_TOOL_ITERATIONS + 1);
    const c = await theCase();
    expect(c.status).toBe('needs_answer');
    expect(c.pending_reason).toMatch(/herramientas/);
    expect(await rows('SELECT id FROM plans')).toHaveLength(0);
  });

  it('con preguntas para el panel → needs_answer (el plan igual se guarda)', async () => {
    await run(scriptedModel([{ text: plan({ panel_questions: [{ question: '¿Qué le ofrecemos con el saldo a favor?', options: ['crédito', 'devolución'] }] }) }]));
    expect((await theCase()).status).toBe('needs_answer');
    expect(await rows('SELECT id FROM plans')).toHaveLength(1);
  });

  it('si ya hay un paso panel_question, panel_questions (aunque con otra redacción) no se agregan: queda una sola pregunta', async () => {
    const q = { question: '¿Qué le ofrecemos con el saldo a favor?', options: ['crédito', 'devolución'] };
    const dup = { type: 'panel_question', ...q };
    await run(scriptedModel([{ text: plan({ steps: [dup, { type: 'customer_message', text: 'ya te confirmo' }], panel_questions: [{ question: 'otra redacción' }] }) }]));
    const steps = await rows('SELECT type, payload FROM steps ORDER BY position');
    expect(steps.map((x) => x.type)).toEqual(['panel_question', 'customer_message']);
    expect(steps[0].payload.question).toBe(q.question);
  });

  it('solo panel_questions (sin pasos panel_question) → se guardan como pasos al principio', async () => {
    const q = { question: '¿Qué le ofrecemos con el saldo a favor?', options: ['crédito', 'devolución'] };
    await run(scriptedModel([{ text: plan({ steps: [{ type: 'customer_message', text: 'ya te confirmo' }], panel_questions: [q, { question: 'otra' }] }) }]));
    const steps = await rows('SELECT type, payload FROM steps ORDER BY position');
    expect(steps.map((x) => x.type)).toEqual(['panel_question', 'panel_question', 'customer_message']);
    expect(steps.map((x) => x.payload.question ?? null)).toEqual([q.question, 'otra', null]);
  });

  it('inválida y luego válida: reintenta UNA vez enviando los errores en español y guarda', async () => {
    const bad = plan({ steps: [{ type: 'teleport' }] });
    const model = scriptedModel([{ text: bad }, { text: plan() }]);
    await run(model);
    expect(model.calls).toHaveLength(2);
    const retry = model.calls[1]!.messages;
    expect(retry.at(-2)).toEqual({ role: 'assistant', text: bad });
    expect(lastUserText(model.calls[1]!)).toContain('tipo de paso desconocido');
    expect((await theCase()).status).toBe('to_review');
    expect(await rows('SELECT version FROM plans')).toHaveLength(1);
  });

  it('JSON roto cuenta como inválido y también se reintenta', async () => {
    const model = scriptedModel([{ text: 'no es json' }, { text: plan() }]);
    await run(model);
    expect(model.calls).toHaveLength(2);
    expect((await theCase()).status).toBe('to_review');
  });

  it('inválida dos veces: needs_answer con el error, no guarda plan y no reintenta de nuevo', async () => {
    const bad = plan({ steps: [{ type: 'manual', action: 'refund', amount: 5 }] });
    const model = scriptedModel([{ text: bad }, { text: bad }, { text: plan() }]);
    await run(model);
    expect(model.calls).toHaveLength(2);
    const c = await theCase();
    expect(c.status).toBe('needs_answer');
    expect(c.pending_reason).toContain('acción no permitida');
    expect(c.current_plan_id).toBeNull();
    expect(await rows('SELECT id FROM plans')).toHaveLength(0);
  });

  it('el modelo falla: needs_answer con el motivo, sin plan; un plan anterior se conserva', async () => {
    await run(scriptedModel([{ text: plan() }]));
    const before = (await theCase()).current_plan_id;
    await run(scriptedModel([new Error('DeepSeek respondió 500')]));
    const c = await theCase();
    expect(c.status).toBe('needs_answer');
    expect(c.pending_reason).toContain('DeepSeek respondió 500');
    expect(c.current_plan_id).toBe(before);
    expect(await rows('SELECT id FROM plans')).toHaveLength(1);
  });

  it.each([
    ['el modelo falla', () => [new Error('DeepSeek respondió 500')]],
    ['JSON inválido dos veces', () => [{ text: 'no es json' }, { text: '{rota' }]],
    ['plan inválido dos veces', () => [{ text: plan({ steps: [{ type: 'teleport' }] }) }, { text: plan({ steps: [{ type: 'teleport' }] }) }]],
  ])('falla (%s): plans, steps y current_plan_id quedan idénticos', async (_n, script) => {
    await run(scriptedModel([{ text: plan() }]));
    const snap = async () => ({
      plans: await rows('SELECT * FROM plans ORDER BY id'),
      steps: await rows('SELECT * FROM steps ORDER BY id'),
      current: (await theCase()).current_plan_id,
    });
    const before = await snap();
    await run(scriptedModel(script() as never));
    expect(await snap()).toEqual(before);
    expect((await theCase()).status).toBe('needs_answer');
  });

  it('segundo turno: plan v2 inmutable, el v1 sigue ahí y el modelo ve el plan vigente', async () => {
    await run(scriptedModel([{ text: plan() }]));
    const model = scriptedModel([{ text: plan({ wants_now: 'ahora despachar' }) }]);
    await run(model);
    expect(JSON.stringify(model.calls[0]!.messages)).toContain('cobrar el pago');
    expect((await rows('SELECT version, wants_now FROM plans ORDER BY version')).map((p) => [p.version, p.wants_now])).toEqual([[1, 'cobrar el pago'], [2, 'ahora despachar']]);
    expect((await theCase()).current_plan_id).not.toBeNull();
  });

  it('PampaServers caído: el turno corre igual y el modelo lo sabe', async () => {
    const model = scriptedModel([{ text: plan() }]);
    await run(model, fakeBackoffice(true));
    expect(JSON.stringify(model.calls[0]!.messages)).toContain('No se pudo consultar PampaServers');
    expect((await theCase()).status).toBe('to_review');
  });

  it('poller: una replanificación vencida corre el turno del agente', async () => {
    await addMessage(pool, 1, { body: 'hola' });
    await scheduleReplan(pool, 1, 'customer', -1000);
    const model = scriptedModel([{ text: plan() }]);
    expect(await pollReplans(pool, makeReplanHandler({ pool, model, backoffice: fakeBackoffice(), voicePath }))).toBe(1);
    expect(model.calls).toHaveLength(1);
    expect((await theCase()).status).toBe('to_review');
  });

  describe('S8: validaciones con el hilo y el equipo', () => {
    const pay = (id: string) => plan({ steps: [{ type: 'manual', action: 'register_payment', amount: 120000, account: 'mp', receipt_message_id: id }, { type: 'customer_message', text: 'listo!' }] });
    it('receipt_message_id inventado → se reintenta con error en español y luego needs_answer', async () => {
      await addMessage(pool, 1, { body: 'comprobante' });
      const model = scriptedModel([{ text: pay('999') }, { text: pay('wamid.inventado') }]);
      await run(model);
      expect(model.calls).toHaveLength(2);
      expect(lastUserText(model.calls[1]!)).toContain('receipt_message_id');
      const c = await theCase();
      expect(c.status).toBe('needs_answer');
      expect(c.pending_reason).toContain('receipt_message_id');
      expect(await rows('SELECT id FROM plans')).toHaveLength(0);
    });
    it('receipt_message_id real (id de un mensaje de la clienta) → se acepta', async () => {
      const id = await addMessage(pool, 1, { kind: 'image', body: 'comprobante' });
      await run(scriptedModel([{ text: pay(String(id)) }]));
      expect((await theCase()).status).toBe('to_review');
    });
    it('el id de un mensaje de OTRA clienta no vale', async () => {
      await pool.query(`INSERT INTO customers (phone) VALUES ('5492')`);
      const other = await addMessage(pool, 2, { body: 'ajeno' });
      await addMessage(pool, 1, { body: 'mío' });
      await run(scriptedModel([{ text: pay(String(other)) }, { text: pay(String(other)) }]));
      expect((await theCase()).status).toBe('needs_answer');
    });
    const tm = (to: string) => plan({ steps: [{ type: 'team_message', to, text: '¿hay video?' }, { type: 'customer_message', text: 'ya averiguo' }, { type: 'wait', wait_for: 'team', reason: 'video' }] });
    it('team_message a un contacto inexistente (Katia, sin contactos) → inválido', async () => {
      const model = scriptedModel([{ text: tm('Katia') }, { text: tm('Katia') }]);
      await run(model);
      expect(model.calls).toHaveLength(2);
      expect(lastUserText(model.calls[1]!)).toContain('Katia');
      expect((await theCase()).status).toBe('needs_answer');
    });
    it('team_message a un contacto existente (nombre sin importar mayúsculas, o teléfono) → válido', async () => {
      await pool.query(`INSERT INTO team_contacts (name, phone) VALUES ('Lucía', '5492222')`);
      await run(scriptedModel([{ text: tm('lucía') }]));
      expect((await theCase()).status).toBe('to_review');
      await run(scriptedModel([{ text: tm('5492222') }]));
      expect(await rows('SELECT id FROM plans')).toHaveLength(2);
    });
    it('mensaje a la clienta que promete la guía → se reintenta y se corrige', async () => {
      const bad = plan({ steps: [{ type: 'customer_message', text: 'te pasamos la guía!' }] });
      const model = scriptedModel([{ text: bad }, { text: plan() }]);
      await run(model);
      expect(model.calls).toHaveLength(2);
      expect((await theCase()).status).toBe('to_review');
    });
  });

  describe('S8: esperar al equipo en una replanificación', () => {
    const waitOnly = plan({ steps: [{ type: 'customer_message', text: 'sigo averiguando' }, { type: 'wait', wait_for: 'team', reason: 'respuesta' }] });
    const asking = plan({ steps: [{ type: 'panel_question', question: '¿video?' }, { type: 'customer_message', text: 'lo consulto' }, { type: 'wait', wait_for: 'team', reason: 'respuesta' }] });
    it('sin pregunta previa, wait team sin pregunta → rechazado (reintento y needs_answer)', async () => {
      const model = scriptedModel([{ text: waitOnly }, { text: waitOnly }]);
      await run(model);
      expect(model.calls).toHaveLength(2);
      expect((await theCase()).status).toBe('needs_answer');
      expect((await theCase()).pending_reason).toContain('esperar al equipo sin preguntarle nada');
    });
    it('con un panel_question pendiente en el plan vigente, el plan nuevo puede esperar al equipo sin repetirla', async () => {
      await run(scriptedModel([{ text: asking }]));
      await run(scriptedModel([{ text: waitOnly }]));
      expect(await rows('SELECT version FROM plans')).toHaveLength(2);
    });
    it('si la pregunta del plan vigente ya está done, no cuenta', async () => {
      await run(scriptedModel([{ text: asking }]));
      await pool.query(`UPDATE steps SET status = 'done' WHERE type = 'panel_question'`);
      await run(scriptedModel([{ text: waitOnly }, { text: waitOnly }]));
      expect(await rows('SELECT version FROM plans')).toHaveLength(1);
    });
  });

  it('una excepción en las validaciones con la base NO se informa como JSON inválido', async () => {
    const orig = pool.query.bind(pool);
    (pool as unknown as { query: unknown }).query = (sql: unknown, ...a: unknown[]) =>
      typeof sql === 'string' && sql.includes('SELECT name, phone FROM team_contacts') ? Promise.reject(new Error('base caída')) : (orig as (...x: unknown[]) => unknown)(sql, ...a);
    const model = scriptedModel([{ text: plan() }, { text: plan() }]);
    try {
      await run(model);
    } finally {
      (pool as unknown as { query: unknown }).query = orig;
    }
    expect(model.calls).toHaveLength(1);
    const c = await theCase();
    expect(c.status).toBe('needs_answer');
    expect(c.pending_reason).toContain('base caída');
    expect(c.pending_reason).not.toContain('JSON');
  });
});
