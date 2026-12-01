import { BackofficeError, type Backoffice } from '../../src/backoffice/port.js';
import type { ChatModel, ChatMessage, ModelReply, ToolDef } from '../../src/agent/port.js';

export interface Call { system: string; messages: ChatMessage[]; tools: ToolDef[] }

/** Modelo con respuestas guionadas: una por llamada; un Error se lanza. Guarda lo que recibió (copiado). */
export function scriptedModel(script: (ModelReply | Error)[]): ChatModel & { calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    async complete(input) {
      calls.push({ system: input.system, messages: structuredClone(input.messages), tools: input.tools });
      const next = script[calls.length - 1];
      if (!next) throw new Error('el guion se acabó');
      if (next instanceof Error) throw next;
      return next;
    },
  };
}

export const customerSummary = { id: 'bo1', name: 'Ana Pérez', phone: '5491111', phones: ['5491111'], taxId: null, externalId: null, tiktokUsers: [], pickupInStore: false, raw: {} };

/** Backoffice de mentira: cuenta las llamadas por método. `failing` hace fallar todo con BackofficeError. */
export function fakeBackoffice(failing = false): Backoffice & { calls: string[] } {
  const calls: string[] = [];
  const t = <T>(name: string, v: T) => async (..._a: unknown[]): Promise<T> => {
    calls.push(name);
    if (failing) throw new BackofficeError('network', 'sin conexión');
    return v;
  };
  return {
    calls,
    findCustomerByPhone: t('findCustomerByPhone', { kind: 'one' as const, customer: customerSummary, activeGroups: [] }),
    customerProfile: t('customerProfile', { customer: customerSummary, account: { balance: -15000 }, orders: [], groups: [], refundableCredits: [], refundableTotalArs: 0, pickupPersons: [], history: [] } as never),
    group: t('group', { id: 'g1', status: 'open', orders: [] } as never),
    order: t('order', { id: 'o1', paymentStatus: 'parcial' } as never),
    companyInfo: t('companyInfo', { company: { name: 'K&P' }, bankAccounts: [], minimumPurchase: null, policies: [], raw: {} } as never),
    agentStatus: t('agentStatus', { status: 'automatic' as const, reason: null, raw: {} }),
    searchProducts: t('searchProducts', [{ id: 'p1', code: null, name: 'Musculosa', price: null, hasVariants: true, availableStock: 5, variants: [] }] as never),
  };
}
