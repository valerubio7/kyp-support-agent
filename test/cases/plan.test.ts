import { describe, expect, it } from 'bun:test';
import { validatePlan } from '../../src/cases/plan.js';

const plan = (steps: unknown[], over: Record<string, unknown> = {}) => ({ wants_now: 'cobrar', steps, panel_questions: [], ...over });
const msg = { type: 'customer_message', text: 'hola' };
const wait = { type: 'wait', wait_for: 'customer', reason: 'espera comprobante' };
const pay = { type: 'manual', action: 'register_payment', amount: 1500.5, account: 'mp-1' };
const errors = (input: unknown) => {
  const r = validatePlan(input);
  if (r.ok) throw new Error('se esperaba un plan inválido');
  return r.errors;
};

describe('validatePlan (S3)', () => {
  it('acepta un plan válido con todos los tipos y devuelve el plan tipado', () => {
    const input = plan(
      [
        { type: 'team_message', to: 'Ana', text: 'está armado?' },
        { type: 'panel_question', question: '¿cuenta?', options: ['a', 'b'] },
        pay,
        { type: 'manual', action: 'dispatch', group_id: 'g1' },
        { type: 'backoffice_change', action: 'update_shipping', fields: { calle: 'x' } },
        { type: 'backoffice_change', action: 'create_ticket', ticket_type: 'reclamo', summary: 's' },
        msg,
        wait,
      ],
      { panel_questions: [{ question: '¿ok?' }, { question: '¿otra?', options: ['si', 'no'] }] },
    );
    const r = validatePlan(input);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.plan).toEqual(input);
  });

  it('rechaza un tipo de paso desconocido', () => {
    expect(errors(plan([{ type: 'borrar_todo' }])).length).toBeGreaterThan(0);
  });

  it('rechaza una acción fuera de la lista blanca (manual y backoffice_change)', () => {
    expect(errors(plan([{ type: 'manual', action: 'refund', amount: 1 }])).length).toBeGreaterThan(0);
    expect(errors(plan([{ type: 'backoffice_change', action: 'delete_customer' }])).length).toBeGreaterThan(0);
  });

  it('rechaza montos no positivos o no numéricos', () => {
    for (const amount of [0, -5, '100', Number.NaN])
      expect(errors(plan([{ ...pay, amount }])).length).toBeGreaterThan(0);
  });

  it('rechaza campos que faltan o sobran, y la salida que no es un plan', () => {
    expect(errors(plan([{ type: 'wait', wait_for: 'nadie', reason: 'x' }])).length).toBeGreaterThan(0);
    expect(errors(plan([{ ...msg, extra: 1 }])).length).toBeGreaterThan(0);
    expect(errors({ wants_now: 'x' }).length).toBeGreaterThan(0);
    expect(errors('hola').length).toBeGreaterThan(0);
  });

  it('el mensaje a la clienta tiene que ir último en su tramo', () => {
    const e = errors(plan([msg, pay]));
    expect(e).toEqual([expect.stringMatching(/mensaje a la clienta.*último/i)]);
    expect(errors(plan([msg, msg])).length).toBe(1);
    expect(errors(plan([msg, { type: 'team_message', to: 'Ana', text: 'x' }, wait])).length).toBe(1);
  });

  it('un mensaje antes de un wait, con pasos después del wait, es válido', () => {
    expect(validatePlan(plan([pay, msg, wait, pay, msg])).ok).toBe(true);
    expect(validatePlan(plan([msg])).ok).toBe(true);
    expect(validatePlan(plan([msg, wait])).ok).toBe(true);
  });

  it('errores en español y reportados todos juntos', () => {
    const e = errors(plan([{ type: 'borrar_todo' }, { ...pay, amount: -1 }]));
    expect(e.length).toBeGreaterThanOrEqual(2);
    expect(e.every((x) => typeof x === 'string' && x.length > 0)).toBe(true);
  });
});
