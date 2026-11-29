import { describe, expect, it } from 'bun:test';
import { createToolRunner, toolDefs } from '../../src/agent/tools.js';
import { fakeBackoffice } from './fakes.js';

describe('herramientas del agente (S5)', () => {
  it('expone exactamente las cinco lecturas', () => {
    expect(toolDefs.map((t) => t.name).sort()).toEqual(['get_agent_status', 'get_company_info', 'get_customer_profile', 'get_group', 'get_order']);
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
});
