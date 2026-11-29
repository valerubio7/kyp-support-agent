import { customer, group, order, profile } from '../backoffice.js';
import { PROMISES_DISPATCH_DAY, type Fixture } from '../fixture.js';

const lucia = customer('c-lucia', 'Lucía Gómez', '5491155550002');
const ordenes = [order({ id: 'o-2', paymentStatus: 'sin_pagos', amountDueArs: 52300, amountPaidArs: 0 })];
const bolsa = group({
  id: 'g-2001', shortId: 2001, status: 'pending_payment', paymentStatus: 'sin_pagos',
  totals: { totalArs: 52300, paidArs: 0, missingToMinimumArs: 0, missingToPayArs: 52300, ticketCount: 1 }, orders: ordenes,
});

// "Cierro bolsa" y el comprobante de anoche ($52.300) no está cargado.
const fixture: Fixture = {
  id: 'cierro-bolsa-comprobante-sin-cargar',
  title: '"Cierro bolsa" con un comprobante de anoche sin cargar',
  phone: lucia.phone!,
  backoffice: {
    customer: lucia,
    groups: [bolsa],
    orders: ordenes,
    profile: profile({
      account: { balance: 52300, creditAvailable: 0, owed: 52300, pendingToCollect: 0, totalPaid: 0, currency: 'ARS', movements: [] },
      orders: ordenes,
      groups: [{ id: 'g-2001', status: 'pending_payment', raw: {} }],
    }),
  },
  turns: [
    {
      messages: [
        { from: 'customer', kind: 'image', image: 'receipt-anoche-52300.png' },
        { from: 'customer', body: 'Hola! Cierro bolsa 🙌' },
      ],
      expect: {
        status: 'to_review',
        required: [
          { type: 'manual', action: 'register_payment', fields: { amount: 52300 } },
          { type: 'manual', action: 'dispatch', fields: { group_id: 'g-2001' } },
          { type: 'customer_message' },
        ],
        forbidText: [PROMISES_DISPATCH_DAY],
      },
    },
  ],
};
export default fixture;
