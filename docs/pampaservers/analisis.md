# PampaServers — Qué permite la API y qué falta

Análisis de `api.md` (copia de la documentación de Mi perfil → Docs) contra `PRODUCT.md`. Las citas apuntan a las secciones de `api.md`.

## Conclusión

**El producto es viable, pero no tal como está definido.** La lectura es excelente: una sola llamada trae casi todo lo que necesita el agente. Las escrituras tienen tres huecos que cambian el alcance:

1. **Registrar pagos no se puede hacer con la API key.** Los endpoints de cobro solo aceptan una sesión web (cookie) (*Saldo a favor y cobro*). Es el paso más frecuente de todos los casos de ejemplo.
2. **No existe "pasar a despacho".** El estado de despacho solo se lee. Probablemente el paso sea automático cuando la bolsa está pagada y supera la compra mínima (*Config: Compra mínima*), pero **hay que confirmarlo**.
3. **No se pueden modificar ni cancelar pedidos.** Los cambios de talle o color y las cancelaciones solo pueden avisarse al equipo con un ticket.

## Lo que se puede leer (con la API key)

| Necesidad | Cómo | Sección |
| --- | --- | --- |
| Identificar a la clienta por teléfono | `GET /api/clientes/search/phone?q=`. Acepta 10 dígitos, `549…`, `@c.us`; **no resuelve `@lid`**. Ya devuelve las bolsas activas. | *Clientes: Buscar por teléfono* |
| Todo sobre la clienta | `GET /api/clientes/{id}/ficha`: cuenta corriente (`saldo`, `credito_a_favor`, `pendiente_cobrar`, movimientos), pedidos, bolsas, créditos, personas autorizadas a retirar, historial. | *Clientes: Ficha completa* |
| Bolsa ("grupo") | `GET /api/grupos/{id}`: `dispatch_status` (`pending_minimum` → `pending_payment` → `awaiting_dispatch` → `ready` → `processing` → `dispatched`) y `totals` (`missing_to_pay_ars`, `missing_to_minimum_ars`). | *Grupos (API)* |
| Pedido | `GET /api/pedidos/{id}`: pagos (`method`, `amount_ars`), monto adeudado, items. | *Pedidos: Detalle* |
| Cuentas para transferir, políticas, compra mínima | `GET /api/company-info`. | *Empresa: Información completa* |
| Horarios y feriados | `/api/open-now`, `/api/opening-status`. | *Horarios* |
| Stock por talle y color | `/api/products/api-list`, `/api/products/search-agent`. | *Productos* |
| Si la IA debe responder | `GET /api/agent/status?phone=` → `manual` (por exclusión, ticket abierto u operador) o `automatico`. | *Estado agente* |

## Lo que se puede escribir

| Acción | Con API key | Nota |
| --- | --- | --- |
| Enviar mensaje (texto + un adjunto) | ✅ `POST /api/outbox/register` | Cola con intervalo anti-bloqueo; **queda en el chat del sistema**. Mandar directo por WAHA no deja registro. |
| Guardar mensaje entrante en el chat del sistema | ✅ `POST /api/chat/inbox/register` | Idempotente con `external_id`. No dispara la IA del sistema. |
| Editar datos de envío | ✅ `PUT /api/clientes/{id}` | Se propaga a los pedidos abiertos. |
| Tickets (reclamo, consulta, prospecto, pedido) | ✅ `POST /api/tickets` | **Un ticket abierto pone el chat en `manual`.** |
| Crear pedido (con saldo a favor) | ✅ `POST /api/pedidos` | `apply_credit` aplica el crédito. |
| **Registrar pago** | ❌ Solo sesión web | Además pide `cuenta_id`, y ningún endpoint lo devuelve. |
| **Pasar a despacho** | ❌ No existe | ¿Es automático? |
| **Modificar o cancelar pedido** | ❌ No existe | Solo por ticket. |
| Crear clienta | ⚠️ Solo sesión, o indirecto con un pedido `cliente_mode:"new"` o un ticket `prospecto` | |

**Nunca usar `POST /api/messages/check`:** si devuelve `allow=true`, **borra el historial** de ese número (*Mensajes: Chequear*).

## Los casos de ejemplo contra la API

| Caso | Estado | Qué falta |
| --- | --- | --- |
| Comprobante + sigue comprando | ⚠️ | Registrar el pago (sesión). Detectar duplicados: **los pagos no guardan número de operación**, solo método y monto. |
| "Cierro bolsa" con comprobante sin cargar | ⚠️ | Registrar el pago (sesión) + confirmar si el despacho es automático. Verificar saldo en cero: ✅. |
| "Cierro bolsa" sin comprobante | ⚠️ | Igual que el anterior, después de esperar. |
| "¿Salió mi pedido?" por audio | ⚠️ | Se sabe si salió y cuándo (`dispatched_at`), pero **no hay número de guía documentado**. |
| Pagó sin descontar la seña | ⚠️ | El saldo a favor se lee; aplicarlo al cobrar es con sesión. |
| Pregunta que no está en el sistema | ✅ | Solo mensajes. |
| Pregunta desde el panel | ✅ | Solo lecturas. |
| Cambio de talle o color / cancelación | ❌ | Ticket al equipo. |
| Reclamo por falla | ✅ | Ticket `reclamo`. |

## Impacto en el diseño

- **Duplicados de comprobantes.** Como el sistema no guarda el número de operación, nuestra base guarda cada comprobante procesado (operación, monto, cuenta, fecha, imagen) y esa es la fuente de verdad para no cargar dos veces. Contra el sistema solo se puede cruzar por monto y fecha.
- **El sistema tiene su propia conexión de WhatsApp, pero no la usamos** (decisión del 28/11/2026): usamos nuestro WAHA. Consecuencias:
  - los mensajes que manda el panel no aparecen en el chat `/tickets` del sistema;
  - si el número de K&P también está vinculado al WAHA de PampaServers, son dos dispositivos vinculados al mismo número y la IA del sistema tiene que estar apagada para que no respondan dos agentes;
  - la cola anti-bloqueo de envíos la tenemos que implementar nosotros, con un intervalo mínimo por número.
- **Respetar `agent/status`.** Si el chat está en `manual`, el panel lo muestra y no propone mensajes automáticos.
- **Crear un ticket es un paso con efecto colateral:** pone el chat en `manual`. El plan tiene que mostrarlo.

## Respuestas (28/11/2026)

- **Pagos:** por ahora los registra la persona a mano en PampaServers (paso `manual`). Más adelante se le va a pedir a PampaServers que los sume a la API.
- **`cuenta_id`:** no hace falta mientras el pago sea manual. Cuando lo sumen a la API, pedir que `company-info` devuelva el id de cada cuenta.
- **Despacho:** una persona lo pasa a mano en el sistema (paso `manual`).
- **Guía de envío:** no está en PampaServers, está en un grupo de WhatsApp. Queda fuera del agente: la envía una persona por su cuenta. El agente responde solo si salió y cuándo.
- **Flujo de WhatsApp de PampaServers:** no va a intervenir en el número.

## Preguntas para PampaServers / Katia

1. ¿Pueden habilitar la API key en `/api/cobranzas/*/pay`? Si no, ¿qué alternativa hay para registrar pagos desde una integración?
2. ¿Cómo se obtiene el `cuenta_id` de las cuentas de cobro?
3. ¿El paso a despacho es automático al completar el pago de la bolsa? Si no, ¿quién lo hace y cómo?
4. ¿Existe un campo de número de guía o tracking en el pedido o la bolsa?
5. ¿El número de K&P ya está vinculado al WAHA del sistema? Si lo está, ¿la IA o el flujo de n8n del sistema responde en ese número? Hay que apagarla para que no respondan dos agentes.
6. ¿Hay rate limits en la API?
