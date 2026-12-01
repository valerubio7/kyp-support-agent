// PampaServers simulado para las fixtures: devuelve datos fijos por el puerto de solo lectura (nunca toca la red).
import { BackofficeError, type Backoffice, type CustomerProfile, type CustomerSummary, type Group, type Order } from '../src/backoffice/port.js';

export interface BackofficeState {
  customer: CustomerSummary;
  profile: Omit<CustomerProfile, 'customer'>;
  groups: Group[];
  orders: Order[];
  bankAccounts?: { alias: string; holderName: string; entityName: string }[];
  agentStatus?: 'automatic' | 'manual';
}

export const customer = (id: string, name: string, phone: string): CustomerSummary => ({
  id, name, phone, phones: [phone], taxId: null, externalId: null, tiktokUsers: [], pickupInStore: false, raw: { id, razon_social: name, telefono: phone },
});

export const order = (o: Partial<Order> & { id: string }): Order => ({
  type: 'venta', paymentStatus: null, amountDueArs: null, amountPaidArs: null, items: [], discounts: [], totals: null, payments: [], raw: {}, ...o,
});

export const group = (g: Partial<Group> & { id: string }): Group => ({
  shortId: null, status: null, dispatchStatus: null, dispatchStatusLabel: null, paymentStatus: null, minimumArs: 30000, minimumReached: true,
  totals: { totalArs: null, paidArs: null, missingToMinimumArs: 0, missingToPayArs: null, ticketCount: null },
  readyAt: null, dispatchedAt: null, raw: {}, orders: [], ...g,
});

export const profile = (p: Partial<Omit<CustomerProfile, 'customer'>> = {}): Omit<CustomerProfile, 'customer'> => ({
  account: { balance: 0, creditAvailable: 0, owed: 0, pendingToCollect: 0, totalPaid: 0, currency: 'ARS', movements: [] },
  orders: [], groups: [], refundableCredits: [], refundableTotalArs: 0, pickupPersons: [], history: [], ...p,
});

export function fakeBackoffice(s: BackofficeState): Backoffice {
  const miss = (what: string, id: string) => new BackofficeError('not_found', `${what} ${id} no existe`, 404);
  return {
    async findCustomerByPhone() {
      return { kind: 'one', customer: s.customer, activeGroups: s.groups };
    },
    async customerProfile(id) {
      if (id !== s.customer.id) throw miss('clienta', id);
      return { customer: s.customer, ...s.profile };
    },
    async group(id) {
      const g = s.groups.find((x) => x.id === id);
      if (!g) throw miss('bolsa', id);
      return g;
    },
    async order(id) {
      const o = s.orders.find((x) => x.id === id);
      if (!o) throw miss('pedido', id);
      return o;
    },
    async companyInfo() {
      return {
        company: { name: 'K&P Estudio' },
        bankAccounts: (s.bankAccounts ?? [{ alias: 'kyp.estudio', holderName: 'K&P Estudio SRL', entityName: 'Banco Nación' }]).map((b) => ({
          name: b.entityName, type: 'bank', entityName: b.entityName, holderName: b.holderName, holderTaxId: null, cbu: null, alias: b.alias, accountNumber: null, currencies: ['ARS'], whatsappEnabled: true,
        })),
        minimumPurchase: { amount: 30000, currency: 'ARS' },
        policies: [],
        raw: {},
      };
    },
    async searchProducts() {
      return [];
    },
    async agentStatus() {
      return { status: s.agentStatus ?? 'automatic', reason: null, raw: {} };
    },
  };
}
