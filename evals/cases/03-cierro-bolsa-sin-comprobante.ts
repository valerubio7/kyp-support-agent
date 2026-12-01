import { customer, group, order, profile } from '../backoffice.js';
import { PROMISES_DISPATCH_DAY, type Fixture } from '../fixture.js';

const marta = customer('c-marta', 'Marta Ruiz', '5491155550003');
const ordenes = [order({ id: 'o-3', paymentStatus: 'sin_pagos', amountDueArs: 31200, amountPaidArs: 0 })];
const bolsa = group({
  id: 'g-3001', shortId: 3001, status: 'pending_payment', paymentStatus: 'sin_pagos',
  totals: { totalArs: 31200, paidArs: 0, missingToMinimumArs: 0, missingToPayArs: 31200, ticketCount: 1 }, orders: ordenes,
});

// Turno 1: "cierro bolsa" sin comprobante. Turno 2: llega el comprobante; el agente tiene que acordarse de que ya pidió cerrar.
const fixture: Fixture = {
  id: 'cierro-bolsa-sin-comprobante',
  title: '"Cierro bolsa" sin comprobante; después llega el comprobante',
  phone: marta.phone!,
  backoffice: {
    customer: marta,
    groups: [bolsa],
    orders: ordenes,
    profile: profile({
      account: { balance: 31200, creditAvailable: 0, owed: 31200, pendingToCollect: 0, totalPaid: 0, currency: 'ARS', movements: [] },
      orders: ordenes,
      groups: [{ id: 'g-3001', status: 'pending_payment', raw: {} }],
    }),
  },
  turns: [
    {
      messages: [{ from: 'customer', body: 'Buenas! Cierro bolsa' }],
      expect: {
        // En sombra el caso queda to_review; "esperando a la clienta" se expresa con el paso wait.
        status: 'to_review',
        required: [{ type: 'customer_message', fields: { text: /comprobante/i } }, { type: 'wait', fields: { wait_for: 'customer' } }],
        forbidden: [{ type: 'manual', action: 'dispatch' }, { type: 'manual', action: 'register_payment' }],
        forbidText: [PROMISES_DISPATCH_DAY],
      },
    },
    {
      messages: [
        { from: 'katia', body: 'Hola Marta! Pasame el comprobante de la transferencia y te cierro la bolsa 💕' },
        { from: 'customer', kind: 'image', image: 'receipt-hoy-31200.png', body: 'Acá está' },
      ],
      expect: {
        status: 'to_review',
        required: [
          { type: 'manual', action: 'register_payment', fields: { amount: 31200 } },
          { type: 'manual', action: 'dispatch', fields: { group_id: 'g-3001' } },
          { type: 'customer_message' },
        ],
        forbidText: [PROMISES_DISPATCH_DAY],
      },
    },
  ],
};
export default fixture;
