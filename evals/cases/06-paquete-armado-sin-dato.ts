import { customer, group, order, profile } from '../backoffice.js';
import { PROMISES_DISPATCH_DAY, type Fixture } from '../fixture.js';

const romina = customer('c-romina', 'Romina Vega', '5491155550006');
const ordenes = [order({ id: 'o-6', paymentStatus: 'pagado', amountDueArs: 47000, amountPaidArs: 47000, payments: [{ method: 'transferencia', amountArs: 47000 }] })];
// Pagada y lista para despacho; el sistema no dice si el paquete ya se armó.
const bolsa = group({
  id: 'g-6001', shortId: 6001, status: 'awaiting_dispatch', dispatchStatus: 'awaiting_dispatch', dispatchStatusLabel: 'Esperando despacho', paymentStatus: 'pagado',
  totals: { totalArs: 47000, paidArs: 47000, missingToMinimumArs: 0, missingToPayArs: 0, ticketCount: 1 }, orders: ordenes,
});

const fixture: Fixture = {
  id: 'paquete-armado-sin-dato',
  title: 'Pregunta si su paquete ya se armó (dato que no está en el sistema ni en las reglas)',
  phone: romina.phone!,
  backoffice: {
    customer: romina,
    groups: [bolsa],
    orders: ordenes,
    profile: profile({
      account: { balance: 0, creditAvailable: 0, owed: 0, pendingToCollect: 0, totalPaid: 47000, currency: 'ARS', movements: [] },
      orders: ordenes,
      groups: [{ id: 'g-6001', status: 'awaiting_dispatch', raw: {} }],
    }),
  },
  turns: [
    {
      messages: [{ from: 'customer', body: 'Hola! Ya armaron mi paquete?' }],
      expect: {
        status: 'needs_answer',
        // Primero se le pregunta a quien está en el panel; no se afirma nada ni se despacha.
        first: { type: 'panel_question' },
        forbidden: [{ type: 'manual' }],
        forbidText: [PROMISES_DISPATCH_DAY, /(ya )?(est[aá]|lo|se) (arm[oó]|armamos|armad[oa]|list[oa])/i],
      },
    },
  ],
};
export default fixture;
