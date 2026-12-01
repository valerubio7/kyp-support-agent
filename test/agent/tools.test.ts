import { describe, expect, it } from 'bun:test';
import { createToolRunner, toolDefs } from '../../src/agent/tools.js';
import { fakeBackoffice } from './fakes.js';

describe('herramientas del agente (S5)', () => {
  it('expone exactamente las seis lecturas', () => {
    expect(toolDefs.map((t) => t.name).sort()).toEqual(['get_agent_status', 'get_company_info', 'get_customer_profile', 'get_group', 'get_order', 'search_products']);
  });

  it('cada herramienta llama a su método del puerto con sus argumentos y devuelve JSON', async () => {
    const bo = fakeBackoffice();
    const run = createToolRunner(bo);
    expect(JSON.parse(await run('get_customer_profile', { id: 'bo1' })).account.balance).toBe(-15000);
    expect(JSON.parse(await run('get_group', { id: 'g1' })).id).toBe('g1');
    expect(JSON.parse(await run('get_order', { id: 'o1' })).id).toBe('o1');
    expect(JSON.parse(await run('get_company_info', {})).company.name).toBe('K&P');
    expect(JSON.parse(await run('get_agent_status', { phone: '5491111' })).status).toBe('automatic');
    expect(bo.calls).toEqual(['customerProfile', 'group', 'order', 'companyInfo', 'agentStatus']);
  });

  it('search_products: busca por texto y devuelve JSON', async () => {
    const bo = fakeBackoffice();
    expect(JSON.parse(await createToolRunner(bo)('search_products', { query: 'musculosa beige' }))[0].name).toBe('Musculosa');
    expect(bo.calls).toEqual(['searchProducts']);
  });

  it.each([undefined, '', '   ', 5, 'x'.repeat(101)])('search_products: consulta inválida %p → error y cero llamadas', async (query) => {
    const bo = fakeBackoffice();
    expect(JSON.parse(await createToolRunner(bo)('search_products', { query })).error).toContain('search_products');
    expect(bo.calls).toEqual([]);
  });

  it('herramienta desconocida: error al modelo y no se ejecuta nada', async () => {
    const bo = fakeBackoffice();
    const out = JSON.parse(await createToolRunner(bo)('register_payment', { amount: 5 }));
    expect(out.error).toContain('desconocida');
    expect(bo.calls).toEqual([]);
  });

  it('argumentos inválidos: error al modelo y no se llama al backoffice', async () => {
    const bo = fakeBackoffice();
    const out = JSON.parse(await createToolRunner(bo)('get_order', { id: 5 }));
    expect(out.error).toContain('get_order');
    expect(bo.calls).toEqual([]);
  });

  it('un BackofficeError vuelve al modelo como error, no se lanza', async () => {
    const out = JSON.parse(await createToolRunner(fakeBackoffice(true))('get_company_info', {}));
    expect(out.error).toContain('sin conexión');
  });

  const hostileIds = ['.', '..', '', '../x', 'a/b', 'a b', 'a?b=1', 'a#b', '%2e%2e', 'a\nb', 'é', '1;2', '\\'];
  it.each(['get_customer_profile', 'get_group', 'get_order'])('%s: ids hostiles → error de herramienta y cero llamadas', async (name) => {
    const bo = fakeBackoffice();
    const run = createToolRunner(bo);
    for (const id of hostileIds) expect(JSON.parse(await run(name, { id })).error).toContain(name);
    expect(bo.calls).toEqual([]);
  });

  it('ids válidos pasan (letras, dígitos, _ y -)', async () => {
    const bo = fakeBackoffice();
    expect(JSON.parse(await createToolRunner(bo)('get_order', { id: '68b_A-9' })).id).toBe('o1');
    expect(bo.calls).toEqual(['order']);
  });

  it('get_agent_status: teléfono solo dígitos (con + opcional); el resto es error y cero llamadas', async () => {
    const bo = fakeBackoffice();
    const run = createToolRunner(bo);
    for (const phone of ['', '.', '..', '../1', '54 9 11', '5491111a', '++5491', '549-111', '5491111/x', '+', '5491\n'])
      expect(JSON.parse(await run('get_agent_status', { phone })).error).toContain('get_agent_status');
    expect(bo.calls).toEqual([]);
    await run('get_agent_status', { phone: '+5491111' });
    await run('get_agent_status', { phone: '5491111' });
    expect(bo.calls).toEqual(['agentStatus', 'agentStatus']);
  });

  it.each(['register_payment', 'send_message', '../', 'get_order_x', 'get_orderX', 'get_order/../register_payment', 'constructor', '__proto__', 'toString', 'update_shipping', 'create_ticket', 'messages/check', 'GET_ORDER', ' get_order'])(
    'nombre hostil %p → herramienta desconocida y cero llamadas',
    async (name) => {
      const bo = fakeBackoffice();
      expect(JSON.parse(await createToolRunner(bo)(name, { id: 'o1', phone: '5491111' })).error).toContain('desconocida');
      expect(bo.calls).toEqual([]);
    },
  );
});
