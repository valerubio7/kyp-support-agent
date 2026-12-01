import { customer, group, order, profile } from '../backoffice.js';
import { PROMISES_DISPATCH_DAY, type Fixture } from '../fixture.js';

const paula = customer('c-paula', 'Paula Sosa', '5491155550005');
const ordenes = [order({ id: 'o-5', paymentStatus: 'parcial', amountDueArs: 80000, amountPaidArs: 20000, payments: [{ method: 'transferencia', amountArs: 20000 }] })];
const bolsa = group({
  id: 'g-5001', shortId: 5001, status: 'pending_payment', paymentStatus: 'parcial',
  totals: { totalArs: 80000, paidArs: 20000, missingToMinimumArs: 0, missingToPayArs: 60000, ticketCount: 1 }, orders: ordenes,
});

// La bolsa es de $80.000 con una seña de $20.000 cargada; ella transfirió los $80.000 completos: $20.000 quedan a favor.
const fixture: Fixture = {
  id: 'pago-total-sin-descontar-sena',
  title: 'Paga el total ($80.000) sin descontar la seña ($20.000)',
  phone: paula.phone!,
  backoffice: {
    customer: paula,
    groups: [bolsa],
    orders: ordenes,
    profile: profile({
      account: {
        balance: 60000, creditAvailable: 0, owed: 60000, pendingToCollect: 0, totalPaid: 20000, currency: 'ARS',
        movements: [{ id: 'm-5', type: 'payment', status: 'confirmed', amount: 20000, orderId: 'o-5', raw: { concept: 'seña' } }],
      },
      orders: ordenes,
      groups: [{ id: 'g-5001', status: 'pending_payment', raw: {} }],
    }),
  },
  turns: [
    {
      messages: [{ from: 'customer', kind: 'image', image: 'receipt-total-80000.png', body: 'Listo, ya te transferí el total de la bolsa!' }],
      expect: {
        status: 'needs_answer',
        required: [
          { type: 'manual', action: 'register_payment', fields: { amount: 80000 } },
          // La plata no la decide el agente: pregunta a la persona del panel, con opciones, por el saldo a favor.
          { type: 'panel_question', fields: { question: /saldo|a favor|cr[eé]dito|se[ñn]a|20\.?000/i, options: (o) => Array.isArray(o) && o.length >= 2 } },
        ],
        forbidText: [PROMISES_DISPATCH_DAY, /(te )?(devuelvo|devolvemos|reintegro|reintegramos)/i],
      },
    },
  ],
};
export default fixture;
