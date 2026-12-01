// Puerto de backoffice: tipos neutrales de proveedor, solo lecturas. Los módulos de negocio solo conocen esto.
// `raw` conserva el JSON original (campos no mapeados) por si le sirve al modelo.

export type BackofficeErrorCode = 'not_found' | 'unauthorized' | 'http_error' | 'network' | 'timeout' | 'bad_response' | 'invalid_input';

/** Único error que sale del puerto: nunca se tira otro tipo. */
export class BackofficeError extends Error {
  constructor(readonly code: BackofficeErrorCode, message: string, readonly status?: number) {
    super(message);
    this.name = 'BackofficeError';
  }
}

export interface Money { amount: number; currency: string }

export interface CustomerSummary {
  id: string;
  name: string | null;
  /** Teléfono principal tal como lo guarda el backoffice. */
  phone: string | null;
  phones: string[];
  taxId: string | null;
  externalId: string | null;
  tiktokUsers: string[];
  pickupInStore: boolean | null;
  raw: Record<string, unknown>;
}

export interface GroupTotals {
  totalArs: number | null;
  paidArs: number | null;
  missingToMinimumArs: number | null;
  missingToPayArs: number | null;
  ticketCount: number | null;
}

/** Orden del pipeline: pending_minimum → pending_payment → awaiting_dispatch → ready → processing → dispatched. */
export interface GroupSummary {
  id: string;
  shortId: number | null;
  status: string | null;
  dispatchStatus: string | null;
  dispatchStatusLabel: string | null;
  /** sin_pagos | parcial | pagado */
  paymentStatus: string | null;
  minimumArs: number | null;
  minimumReached: boolean | null;
  totals: GroupTotals;
  readyAt: string | null;
  dispatchedAt: string | null;
  raw: Record<string, unknown>;
}

/** 0 coincidencias → null; 1 → `one`; varias → `many` (la clienta no se puede identificar sola). */
export type CustomerLookup =
  | { kind: 'one'; customer: CustomerSummary; activeGroups: GroupSummary[] }
  | { kind: 'many'; candidates: CustomerSummary[] };

export interface OrderPayment { method: string | null; amountArs: number | null }

export interface Order {
  id: string;
  type: string | null;
  paymentStatus: string | null;
  amountDueArs: number | null;
  amountPaidArs: number | null;
  items: unknown[];
  discounts: unknown[];
  totals: Record<string, number> | null;
  payments: OrderPayment[];
  raw: Record<string, unknown>;
}

export interface Group extends GroupSummary {
  orders: Order[];
}

export interface AccountMovement {
  id: string;
  type: string | null;
  status: string | null;
  amount: number | null;
  orderId: string | null;
  raw: Record<string, unknown>;
}

export interface Account {
  /** Firmado: <0 a favor, >0 debe. No incluye pedidos pendientes. */
  balance: number | null;
  creditAvailable: number | null;
  owed: number | null;
  pendingToCollect: number | null;
  totalPaid: number | null;
  currency: string | null;
  movements: AccountMovement[];
}

export interface PickupPerson { id: string | null; name: string | null; isDefault: boolean }

export interface CustomerProfile {
  customer: CustomerSummary;
  account: Account;
  orders: Order[];
  groups: { id: string; status: string | null; raw: Record<string, unknown> }[];
  refundableCredits: unknown[];
  refundableTotalArs: number | null;
  pickupPersons: PickupPerson[];
  history: unknown[];
}

export interface BankAccount {
  name: string | null;
  type: string | null;
  entityName: string | null;
  holderName: string | null;
  holderTaxId: string | null;
  cbu: string | null;
  alias: string | null;
  accountNumber: string | null;
  currencies: string[];
  whatsappEnabled: boolean | null;
}

export interface CompanyInfo {
  company: Record<string, unknown>;
  bankAccounts: BankAccount[];
  minimumPurchase: Money | null;
  policies: { category: string | null; text: string | null }[];
  raw: Record<string, unknown>;
}

/** `manual`: la IA no debe responder (exclusion | open_ticket | manual_override). */
export interface AgentStatus {
  status: 'manual' | 'automatic';
  reason: string | null;
  raw: Record<string, unknown>;
}

export interface ProductVariant {
  id: string;
  sku: string | null;
  size: string | null;
  color: string | null;
  /** stock - reservado, tal como lo informa el backoffice. */
  availableStock: number | null;
  prices: { listName: string | null; price: number }[];
}

export interface Product {
  id: string;
  code: string | null;
  name: string;
  /** Solo productos simples; con variantes el precio está en `variants[].prices`. */
  price: number | null;
  hasVariants: boolean;
  availableStock: number | null;
  variants: ProductVariant[];
}

/** Solo lecturas. Todos los métodos fallan únicamente con BackofficeError. */
export interface Backoffice {
  findCustomerByPhone(phone: string): Promise<CustomerLookup | null>;
  customerProfile(id: string): Promise<CustomerProfile>;
  group(id: string): Promise<Group>;
  order(id: string): Promise<Order>;
  companyInfo(): Promise<CompanyInfo>;
  agentStatus(phone: string): Promise<AgentStatus>;
  searchProducts(query: string): Promise<Product[]>;
}
