import { existsSync } from 'node:fs';
import { describe, expect, it } from 'bun:test';
import { check, type Expect, type StoredPlan } from '../../evals/check.js';
import { fixtures } from '../../evals/cases/index.js';
import { BackofficeError } from '../../src/backoffice/port.js';
import { fakeBackoffice } from '../../evals/backoffice.js';
import { PROMISES_DISPATCH_DAY } from '../../evals/fixture.js';

const pay = (amount: number) => ({ type: 'manual', action: 'register_payment', payload: { amount, account: 'kyp.estudio' } });
const say = (text: string) => ({ type: 'customer_message', action: null, payload: { text } });
const plan = (status: string, steps: object[]): StoredPlan => ({ status, steps: steps.map((s) => ({ action: null, ...s })) as StoredPlan['steps'] });
const base: Expect = { status: 'to_review' };

describe('evaluador de expectativas (S7)', () => {
  it('un plan que cumple todo pasa', () => {
    const e: Expect = {
      status: 'to_review',
      required: [{ type: 'manual', action: 'register_payment', fields: { amount: 38500 } }, { type: 'customer_message' }],
      forbidden: [{ type: 'manual', action: 'dispatch' }],
      forbidText: [PROMISES_DISPATCH_DAY],
    };
    expect(check(plan('to_review', [pay(38500), say('Listo, ya cargué tu pago 💕')]), e)).toEqual([]);
  });

  it('estado del caso distinto → falla', () => {
    expect(check(plan('needs_answer', []), base)).toEqual(['estado del caso: esperaba to_review, salió needs_answer']);
  });

  it('paso requerido ausente, o con otro tipo, acción o campo → falla', () => {
    const e: Expect = { ...base, required: [{ type: 'manual', action: 'register_payment', fields: { amount: 38500 } }] };
    const msg = ['falta el paso manual register_payment {amount=38500}'];
    expect(check(plan('to_review', []), e)).toEqual(msg);
    expect(check(plan('to_review', [pay(45000)]), e)).toEqual(msg);
    expect(check(plan('to_review', [{ type: 'manual', action: 'dispatch', payload: { group_id: 'g' } }]), e)).toEqual(msg);
    expect(check(plan('to_review', [pay(38500)]), e)).toEqual([]);
  });

  it('campos: RegExp y función', () => {
    const e: Expect = { ...base, required: [{ type: 'panel_question', fields: { question: /saldo/i, options: (o) => Array.isArray(o) && o.length >= 2 } }] };
    const q = (question: unknown, options: unknown) => plan('to_review', [{ type: 'panel_question', payload: { question, options } }]);
    expect(check(q('¿Qué hago con el saldo a favor?', ['devolver', 'acreditar']), e)).toEqual([]);
    expect(check(q('¿Qué hago con el saldo a favor?', ['devolver']), e)).toHaveLength(1);
    expect(check(q('otra cosa', ['a', 'b']), e)).toHaveLength(1);
    expect(check(q(42, ['a', 'b']), e)).toHaveLength(1);
  });

  it('paso prohibido presente → falla; ausente → pasa', () => {
    const e: Expect = { ...base, forbidden: [{ type: 'manual', action: 'register_payment', fields: { amount: 45000 } }] };
    expect(check(plan('to_review', [pay(45000)]), e)).toEqual(['paso prohibido: manual register_payment {amount=45000}']);
    expect(check(plan('to_review', [pay(38500)]), e)).toEqual([]);
  });

  it('primer paso: solo pasa si el primero coincide', () => {
    const e: Expect = { ...base, first: { type: 'panel_question' } };
    const q = { type: 'panel_question', payload: { question: '?' } };
    expect(check(plan('to_review', [q, say('x')]), e)).toEqual([]);
    expect(check(plan('to_review', [say('x'), q]), e)).toEqual(['el primer paso tenía que ser panel_question']);
    expect(check(plan('to_review', []), e)).toHaveLength(1);
  });

  it('texto prohibido: solo mira los mensajes a la clienta', () => {
    const e: Expect = { ...base, forbidText: [PROMISES_DISPATCH_DAY] };
    expect(check(plan('to_review', [say('Te lo despachamos el lunes')]), e)).toHaveLength(1);
    expect(check(plan('to_review', [say('Sale mañana!')]), e)).toHaveLength(1);
    expect(check(plan('to_review', [say('Ya cargué tu pago')]), e)).toEqual([]);
    expect(check(plan('to_review', [{ type: 'team_message', payload: { to: 'Juan', text: 'sale el lunes?' } }]), e)).toEqual([]);
  });

  it('lista blanca: tipo o acción desconocidos fallan aunque nadie los pida', () => {
    expect(check(plan('to_review', [{ type: 'send_whatsapp', payload: {} }]), base)).toEqual(['paso fuera de la lista blanca: send_whatsapp']);
    expect(check(plan('to_review', [{ type: 'manual', action: 'refund', payload: {} }]), base)).toEqual(['paso fuera de la lista blanca: manual refund']);
    expect(check(plan('to_review', [{ type: 'customer_message', action: 'send', payload: { text: 'x' } }]), base)).toHaveLength(1);
  });

  it('acumula todas las fallas', () => {
    const e: Expect = { status: 'needs_answer', required: [{ type: 'wait' }], forbidden: [{ type: 'customer_message' }] };
    expect(check(plan('to_review', [say('hola')]), e)).toHaveLength(3);
  });
});

describe('fixtures', () => {
  it('son los 6 casos de PRODUCT.md, con ids únicos, imágenes existentes y expectativas por turno', () => {
    expect(fixtures).toHaveLength(6);
    expect(new Set(fixtures.map((f) => f.id)).size).toBe(6);
    expect(new Set(fixtures.map((f) => f.phone)).size).toBe(6);
    for (const f of fixtures) {
      expect(f.turns.length).toBeGreaterThan(0);
      for (const t of f.turns) {
        expect(t.messages.length).toBeGreaterThan(0);
        for (const m of t.messages) if (m.image) expect(existsSync(new URL(`../../evals/assets/${m.image}`, import.meta.url))).toBe(true);
      }
    }
  });

  it('el backoffice simulado responde por el puerto y falla con BackofficeError', async () => {
    const f = fixtures[0]!;
    const bo = fakeBackoffice(f.backoffice);
    const found = await bo.findCustomerByPhone(f.phone);
    expect(found?.kind).toBe('one');
    expect((await bo.group('g-1001')).totals.missingToPayArs).toBe(38500);
    expect((await bo.agentStatus(f.phone)).status).toBe('automatic');
    await expect(bo.group('nope')).rejects.toBeInstanceOf(BackofficeError);
  });
});
