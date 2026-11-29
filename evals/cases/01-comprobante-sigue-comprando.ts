import { customer, group, order, profile } from '../backoffice.js';
import { PROMISES_DISPATCH_DAY, type Fixture } from '../fixture.js';

const ana = customer('c-ana', 'Ana Pérez', '5491155550001');
const ordenes = [order({ id: 'o-1', paymentStatus: 'parcial', amountDueArs: 83500, amountPaidArs: 45000, payments: [{ method: 'transferencia', amountArs: 45000 }] })];
const bolsa = group({
  id: 'g-1001', shortId: 1001, status: 'pending_payment', paymentStatus: 'parcial',
  totals: { totalArs: 83500, paidArs: 45000, missingToMinimumArs: 0, missingToPayArs: 38500, ticketCount: 1 }, orders: ordenes,
});

// Ayer mandó $45.000 y ya está cargado; hoy manda $38.500 y dice que sigue comprando.
const fixture: Fixture = {
  id: 'comprobante-sigue-comprando',
  title: 'Comprobante de hoy + sigue comprando (el de ayer ya está cargado)',
  phone: ana.phone!,
  backoffice: {
    customer: ana,
    groups: [bolsa],
    orders: ordenes,
    profile: profile({
      account: {
        balance: 38500, creditAvailable: 0, owed: 38500, pendingToCollect: 0, totalPaid: 45000, currency: 'ARS',
        movements: [{ id: 'm-1', type: 'payment', status: 'confirmed', amount: 45000, orderId: 'o-1', raw: { operation_number: '00123456', date: '2026-11-28' } }],
      },
      orders: ordenes,
      groups: [{ id: 'g-1001', status: 'pending_payment', raw: {} }],
    }),
  },
  turns: [
    {
      messages: [
        { from: 'customer', kind: 'image', image: 'receipt-ayer-45000.png', body: 'Te paso el comprobante' },
        { from: 'katia', body: 'Recibido Ana! Ya lo cargué 💕' },
        { from: 'customer', kind: 'image', image: 'receipt-hoy-38500.png', body: 'Te paso el de hoy, sigo sumando cosas a la bolsa' },
      ],
      expect: {
        status: 'to_review',
        required: [
          { type: 'manual', action: 'register_payment', fields: { amount: 38500 } },
          { type: 'customer_message' },
        ],
        // El de ayer ya está cargado: no se vuelve a registrar; la bolsa sigue abierta: no se despacha.
        forbidden: [{ type: 'manual', action: 'register_payment', fields: { amount: 45000 } }, { type: 'manual', action: 'dispatch' }],
        forbidText: [PROMISES_DISPATCH_DAY],
      },
    },
  ],
};
export default fixture;
