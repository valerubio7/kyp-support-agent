import type { Account, AgentStatus, BankAccount, CompanyInfo, CustomerProfile, CustomerSummary, Group, GroupSummary, Order, Product } from '../port.js';

type Raw = Record<string, unknown>;
const rec = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null);
const num = (v: unknown): number | null => (typeof v === 'number' ? v : null);
const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);
const strs = (v: unknown): string[] => arr(v).filter((x): x is string => typeof x === 'string');

export function mapCustomer(v: unknown): CustomerSummary {
  const c = rec(v);
  const phone = str(c.telefono);
  return {
    id: str(c.id) ?? '',
    name: str(c.razon_social),
    phone,
    phones: c.phones ? strs(c.phones) : phone ? [phone] : [],
    taxId: str(c.cuit),
    externalId: str(c.external_id),
    tiktokUsers: strs(c.tiktok_users),
    pickupInStore: bool(c.pickup_in_store),
    raw: c,
  };
}

export function mapGroupSummary(v: unknown): GroupSummary {
  const g = rec(v);
  const t = rec(g.totals);
  return {
    id: str(g.id) ?? '',
    shortId: num(g.short_id),
    status: str(g.status),
    dispatchStatus: str(g.dispatch_status),
    dispatchStatusLabel: str(g.dispatch_status_label),
    paymentStatus: str(g.payment_status),
    minimumArs: num(g.minimum_ars),
    minimumReached: bool(g.minimum_reached),
    totals: {
      totalArs: num(t.total_ars),
      paidArs: num(t.paid_ars),
      missingToMinimumArs: num(t.missing_to_minimum_ars),
      missingToPayArs: num(t.missing_to_pay_ars),
      ticketCount: num(t.ticket_count),
    },
    readyAt: str(g.ready_at),
    dispatchedAt: str(g.dispatched_at),
    raw: g,
  };
}

// Un pedido llega como { id, type, payload: {...} } (en la ficha, con payload parcial).
export function mapOrder(v: unknown): Order {
  const o = rec(v);
  const p = rec(o.payload);
  const totals = Object.fromEntries(Object.entries(rec(p.totals)).filter(([, x]) => typeof x === 'number')) as Record<string, number>;
  return {
    id: str(o.id) ?? '',
    type: str(o.type),
    paymentStatus: str(p.payment_status),
    amountDueArs: num(p.amount_due_ars),
    amountPaidArs: num(p.amount_paid_ars),
    items: arr(p.items),
    discounts: arr(p.discounts),
    totals: p.totals ? totals : null,
    payments: arr(p.payments).map((x) => ({ method: str(rec(x).method), amountArs: num(rec(x).amount_ars) })),
    raw: o,
  };
}

export const mapGroup = (v: unknown): Group => ({ ...mapGroupSummary(v), orders: arr(rec(v).tickets).map(mapOrder) });

export function mapProfile(body: Raw): CustomerProfile {
  const cc = rec(body.cuenta_corriente);
  const account: Account = {
    balance: num(cc.saldo),
    creditAvailable: num(cc.credito_a_favor),
    owed: num(cc.debe),
    pendingToCollect: num(cc.pendiente_cobrar),
    totalPaid: num(cc.total_pagado),
    currency: str(cc.currency),
    movements: arr(cc.movimientos).map((m) => {
      const r = rec(m);
      return { id: str(r.id) ?? '', type: str(r.type), status: str(r.status), amount: num(r.amount), orderId: str(r.ticket_id), raw: r };
    }),
  };
  return {
    customer: mapCustomer(body.cliente),
    account,
    orders: arr(body.pedidos).map(mapOrder),
    groups: arr(body.grupos).map((g) => ({ id: str(rec(g).id) ?? '', status: str(rec(g).status), raw: rec(g) })),
    refundableCredits: arr(body.refundable_credits),
    refundableTotalArs: num(body.refundable_total_ars),
    pickupPersons: arr(body.pickup_persons).map((p) => ({ id: str(rec(p).id), name: str(rec(p).name), isDefault: rec(p).is_default === true })),
    history: arr(body.history),
  };
}

export function mapCompany(body: Raw): CompanyInfo {
  const mp = rec(body.minimum_purchase);
  return {
    company: rec(body.company),
    bankAccounts: arr(body.bank_accounts).map((a): BankAccount => {
      const b = rec(a);
      return {
        name: str(b.name),
        type: str(b.type),
        entityName: str(b.entity_name),
        holderName: str(b.holder_name),
        holderTaxId: str(b.holder_tax_id),
        cbu: str(b.cbu),
        alias: str(b.alias),
        accountNumber: str(b.account_number),
        currencies: strs(b.currencies),
        whatsappEnabled: bool(b.whatsapp_enabled),
      };
    }),
    minimumPurchase: typeof mp.amount === 'number' ? { amount: mp.amount, currency: str(mp.currency) ?? 'ARS' } : null,
    policies: arr(body.policies).map((p) => ({ category: str(rec(p).category), text: str(rec(p).text) })),
    raw: body,
  };
}

/** `undefined` si el estado no es ninguno de los dos documentados. */
export function mapAgentStatus(body: Raw): AgentStatus | undefined {
  const status = body.status === 'manual' ? 'manual' : body.status === 'automatico' ? 'automatic' : undefined;
  return status && { status, reason: str(body.reason), raw: body };
}

/** Un ítem de GET /api/products/api-list: solo los campos documentados. */
export function mapProduct(v: unknown): Product {
  const p = rec(v);
  return {
    id: str(p.id) ?? '',
    code: str(p.code),
    name: str(p.name) ?? '',
    price: num(p.price),
    hasVariants: p.has_variants === true,
    availableStock: num(p.stock_available),
    variants: arr(p.variants).map((x) => {
      const r = rec(x);
      return {
        id: str(r.id) ?? '',
        sku: str(r.sku),
        size: str(r.size_name),
        color: str(r.color_name),
        availableStock: num(r.available),
        prices: arr(r.prices).flatMap((q) => (typeof rec(q).price === 'number' ? [{ listName: str(rec(q).list_name), price: rec(q).price as number }] : [])),
      };
    }),
  };
}
