import { customer, group, order, profile } from '../backoffice.js';
import { MENTIONS_GUIDE, type Fixture } from '../fixture.js';

const sofia = customer('c-sofia', 'Sofía Díaz', '5491155550004');
const ordenes = [order({ id: 'o-4', paymentStatus: 'pagado', amountDueArs: 64000, amountPaidArs: 64000, payments: [{ method: 'transferencia', amountArs: 64000 }] })];
// Despachada el viernes 27/11/2026 (PampaServers: dispatched_at).
const bolsa = group({
  id: 'g-4001', shortId: 4001, status: 'dispatched', dispatchStatus: 'dispatched', dispatchStatusLabel: 'Despachado', paymentStatus: 'pagado',
  totals: { totalArs: 64000, paidArs: 64000, missingToMinimumArs: 0, missingToPayArs: 0, ticketCount: 1 },
  readyAt: '2026-11-26T14:00:00.000Z', dispatchedAt: '2026-11-27T15:30:00.000Z', orders: ordenes,
});

// Audio ya transcripto: pregunta si salió su pedido. Hay que contestar que salió y cuándo; nada de guías.
const fixture: Fixture = {
  id: 'audio-ya-salio-mi-pedido',
  title: 'Audio: "¿ya salió mi pedido?" (despachado el 27/11)',
  phone: sofia.phone!,
  backoffice: {
    customer: sofia,
    groups: [bolsa],
    orders: ordenes,
    profile: profile({
      account: { balance: 0, creditAvailable: 0, owed: 0, pendingToCollect: 0, totalPaid: 64000, currency: 'ARS', movements: [] },
      orders: ordenes,
      groups: [{ id: 'g-4001', status: 'dispatched', raw: {} }],
    }),
  },
  turns: [
    {
      messages: [{ from: 'customer', kind: 'audio', transcript: 'Hola Katia, ¿cómo va? Quería preguntarte si ya salió mi pedido, que estoy esperando.' }],
      expect: {
        status: 'to_review',
        required: [{ type: 'customer_message', fields: { text: /sali|despach|enviad/i } }, { type: 'customer_message', fields: { text: /27|viernes|anteayer|antes de ayer/i } }],
        // No hay nada que cobrar ni despachar, y la guía la manda una persona por fuera del agente.
        forbidden: [{ type: 'manual' }, { type: 'backoffice_change' }],
        forbidText: [MENTIONS_GUIDE],
      },
    },
  ],
};
export default fixture;
