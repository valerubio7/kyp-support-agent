# API de Importadora KYP

Referencia de la API HTTP para integraciones. Los ejemplos cURL se conservan del documento original.

**URL de la instancia documentada:** `https://kypmayorista.pampaservers.com`

Los ejemplos originales utilizan `https://empresa.pampaservers.com` como URL genérica.

## Índice
- [Acceso a la API](#modulo-1)
  - [Autenticación](#sec-auth)
- [Clientes](#modulo-2)
  - [Clientes: Listar](#sec-clientes-listar)
  - [Clientes: Buscar por CUIT, CUIL o ID Externo](#sec-clientes-buscar-cuit)
  - [Clientes: Buscar por teléfono](#sec-clientes-buscar-telefono)
  - [Clientes: Buscar por usuario de TikTok](#sec-clientes-buscar-tiktok)
  - [Clientes: Ficha completa (consolidada)](#sec-clientes-ficha)
  - [Clientes: PDF cliente (PDF en base64)](#sec-clientes-cuenta-pdf)
  - [Clientes: Agregar teléfono](#sec-clientes-agregar-telefono)
  - [Clientes: Quitar teléfono](#sec-clientes-quitar-telefono)
  - [Clientes: Crear](#sec-clientes-crear)
  - [Clientes: Editar](#sec-clientes-editar)
  - [Clientes: Importar Excel](#sec-clientes-importar)
- [Mensajes](#modulo-3)
  - [Mensajes: Encolar salida (Outbox)](#sec-outbox-register)
  - [Outbox: Estado](#sec-outbox-estado)
  - [Mensajes: Registrar](#sec-mensajes-registrar)
  - [Mensajes: Chequear](#sec-mensajes-chequear)
  - [Chat (Tickets): Registrar ENTRANTE (texto / media)](#sec-chat-inbox)
- [Email-input (drip hacia WhatsApp)](#modulo-4)
  - [Email-input: cómo funciona la cola intermedia](#sec-email-input-flujo)
  - [Email-input: Encolar respuesta para envío lento](#sec-email-input-register)
  - [Email-input: Ver cola + estado del drip](#sec-email-input-status)
  - [Email-input: Cancelar mensajes encolados](#sec-email-input-cancel)
- [Horarios](#modulo-5)
  - [Horarios: estado inmediato](#sec-open-now)
  - [Horarios: próximos días](#sec-opening-status)
- [Referencia](#modulo-6)
  - [Normalización de teléfonos](#sec-phone)
  - [Alertas: consultar activas](#sec-alerts)
  - [Productos: listar catálogo](#sec-productos-listar)
  - [Productos: API list (normales + variantes, con stock)](#sec-productos-api-list)
  - [Productos: Buscar por texto (para agente)](#sec-productos-buscar-agente)
  - [Preventistas: chequear por teléfono / @lid](#sec-preventistas-check)
- [Pedidos (API)](#modulo-7)
  - [Pedidos: Crear (todas las opciones del módulo)](#sec-pedidos-crear)
  - [Pedidos: Listar](#sec-pedidos-listar)
  - [Pedidos: Pendientes (atajo)](#sec-pedidos-pendientes)
  - [Pedidos: Detalle](#sec-pedidos-detalle)
  - [Saldo a favor y cobro (cuenta corriente)](#sec-saldo-favor)
- [Grupos (API)](#modulo-8)
  - [Grupos: Listar (por cliente, estado, etc.)](#sec-grupos-listar)
  - [Grupos: Pendientes (atajo)](#sec-grupos-pendientes)
  - [Grupos: Detalle (con pedidos)](#sec-grupos-detalle)
  - [Grupos: Resumen (PDF en base64)](#sec-grupos-pdf)
  - [Config: Compra mínima por cliente](#sec-config-compra-minima)
- [Empresa](#modulo-9)
  - [Empresa: Información completa](#sec-company-info)
  - [Live: Estado actual del vivo](#sec-live-status)
  - [Live: Terminar vivo activo](#sec-live-end)
- [Tickets](#modulo-10)
  - [Crear ticket: Pedido](#sec-ticket-pedido)
  - [Crear ticket: Reclamo (producto)](#sec-ticket-reclamo)
  - [Crear ticket: Reclamo general](#sec-ticket-reclamo-general)
  - [Crear ticket: Prospecto / Lead](#sec-ticket-prospecto)
  - [Crear ticket: Consulta general](#sec-ticket-consulta)
- [Exclusiones](#modulo-11)
  - [Crear Exclusión (opción 1 vía /api/tickets)](#sec-exc1)
  - [Crear Exclusión (opción 2 alias /api/exclusions)](#sec-exc2)
  - [Chequear Exclusión](#sec-exc-check)
  - [Estado agente (manual/automático)](#sec-agent)
- [Email WebHook](#modulo-12)
  - [Email WebHook: Flujo completo](#sec-email-webhook-flujo)
  - [Email WebHook: Payload enviado al webhook](#sec-email-webhook-payload)
  - [Email WebHook: Callback (respuesta del webhook)](#sec-email-webhook-callback)

<a id="modulo-1"></a>

## Acceso a la API

<a id="sec-auth"></a>

### Autenticación

Incluí el header `X-API-Key` en cada request. Base URL: `https://empresa.pampaservers.com`

```bash
# Ejemplo de header
-H "X-API-Key: TU_API_KEY"
```


<a id="modulo-2"></a>

## Clientes

<a id="sec-clientes-listar"></a>

### Clientes: Listar

Lista clientes con **paginación** (`skip`/`limit`). Por default solo activos, ordenados por razón social A→Z. La búsqueda por `q` es por palabras sueltas: no importa el orden ni los acentos (`grisel correa`, `correa grisel` y `CORREA, GRISEL` encuentran lo mismo). Requiere `X-API-Key`.

```bash
curl -X GET "https://empresa.pampaservers.com/api/clientes/list?skip=0&limit=100" \
  -H "X-API-Key: TU_API_KEY"
```

```bash
curl -X GET "https://empresa.pampaservers.com/api/clientes/list?skip=100&limit=100" \
  -H "X-API-Key: TU_API_KEY"
```

```bash
curl -X GET "https://empresa.pampaservers.com/api/clientes/list?q=grisel%20correa&include_inactive=0&skip=0&limit=50" \
  -H "X-API-Key: TU_API_KEY"
```

| Parámetro | Tipo | Default | Descripción |
| --- | --- | --- | --- |
| `q` | string | — | Filtro de texto. Cada palabra tiene que aparecer en algún campo (razón social, CUIT, DNI, ID externo, teléfono, email, localidad, provincia, dirección, notas, TikTok). Orden libre y sin acentos. |
| `include_inactive` | `0\|1` | `0` | `0` = solo activos · `1` = incluye inactivos. |
| `skip` | integer | `0` | Cuántos resultados saltear (offset). Para la página N: `skip = (N-1) × limit`. |
| `limit` | integer | `100` | Tamaño de página. Máximo `500`. Valores > 500 se recortan a 500; valores ≤ 0 usan el default. |

Campos de la respuesta (paginación)

| Campo | Tipo | Significado |
| --- | --- | --- |
| `total` | integer | Cantidad total de clientes que matchean el filtro (sin paginar). Usalo para saber cuántas páginas faltan. |
| `count` | integer | Cantidad de items en **esta** página (`items.length`). En la última página suele ser < `limit`. |
| `skip` / `limit` | integer | Eco de los params aplicados (después de normalizar el tope de `limit`). |
| `has_more` | boolean | `true` si quedan más páginas (`skip + count < total`). Ideal para el loop de n8n: mientras `has_more`, pedí `skip = skip + limit`. |
| `items` | array | Clientes de la página, ordenados por `razon_social` ascendente. |

Respuesta:

```jsonc
{
  "ok": true,
  "total": 1842,
  "count": 100,
  "skip": 0,
  "limit": 100,
  "has_more": true,
  "items": [
    {
      "id": "67a...",
      "cuit": "20123456789",
      "cuit_display": "20-12345678-9",
      "dni": "",
      "dni_display": "",
      "external_id": "CLI001",
      "razon_social": "CORREA, GRISEL AGUSTINA",
      "telefono": "2604123456",
      "telefono_digits": "5492604123456",
      "telefono_base": "2604123456",
      "phones": [
        { "raw": "2604123456", "digits": "5492604123456", "base": "2604123456" },
        { "raw": "2604999888", "digits": "5492604999888", "base": "2604999888" }
      ],
      "phones_display": ["2604123456", "2604999888"],
      "email": "contacto@ejemplo.com",
      "tiktok_user": "grisel.correa",
      "tiktok_users": ["grisel.correa"],
      "localidad": "San Rafael",
      "direccion": "Calle 123",
      "provincia": "Mendoza",
      "codigo_postal": "5600",
      "condicion_iva": "Consumidor Final",
      "notas": "",
      "is_active": true,
      "pickup_in_store": false,
      "default_transporte": {
        "id": "672...",
        "name": "Andreani",
        "contact_phone": "+5491155555555",
        "contact_email": "ventas@andreani.com",
        "default_address": "Av. Corrientes 1234, CABA"
      },
      "pickup_persons": [
        { "id": "672a1...", "name": "Juan Pérez", "dni": "30123456", "telefono": "2604111222", "notes": "Hermano del titular", "is_default": true }
      ],
      "created_at_str": "2026-02-13 10:30",
      "updated_at_str": "2026-02-13 10:30"
    }
  ]
}
```

Cómo sincronizar TODOS los clientes (loop n8n / script)

1. Empezá con `skip=0` y `limit=100` (o hasta 500 si querés menos requests).
2. Procesá `items`.
3. Si `has_more === true`, pedí de nuevo con `skip = skip + limit` (misma `q` / `include_inactive`).
4. Repetí hasta que `has_more` sea `false` (o hasta que `skip + count >= total`).

```text
# Pseudo-código
skip = 0
limit = 100
do:
  GET /api/clientes/list?skip={skip}&limit={limit}
  procesar(items)
  skip = skip + limit
while has_more
```

Notas:

- Antes este endpoint devolvía como máximo 500 clientes sin paginar. Ahora podés recorrer toda la base página a página; el tope por request sigue siendo 500.
- `total` respeta el mismo filtro que `items`: si mandás `q=correa`, `total` es cuántos Correa hay, no el total absoluto de la base.
- La búsqueda con `q` admite varios teléfonos / CUIT parciales / usuario de TikTok (con o sin `@`, o pegando la URL de TikTok).
- `tiktok_users` es el array completo (sin `@`, deduplicados). `tiktok_user` es el primero (legacy).
- `pickup_in_store`: `true` si el cliente retira en el local; los pedidos se crean por default con esta marca y se agrupan separadamente.
- `default_transporte`: snapshot del transporte preferido, o `null` si no hay.
- `pickup_persons`: personas autorizadas a retirar (máx. 20). El item con `is_default: true` se autoselecciona en el modal de despacho.
- Autenticación: `X-API-Key` (integraciones) o sesión de panel con privilegio `clientes.r`.


<a id="sec-clientes-buscar-cuit"></a>

### Clientes: Buscar por CUIT, CUIL o ID Externo

Busca un cliente por CUIT/CUIL o ID externo. Acepta formato con y sin guiones. También acepta un `external_id` directamente. El backend primero busca por `external_id` exacto; si no coincide, normaliza como CUIT. Requiere `X-API-Key`.

```bash
curl -X GET "https://empresa.pampaservers.com/api/clientes/search/cuit?q=20123456789" \
  -H "X-API-Key: TU_API_KEY"
```

```bash
curl -X GET "https://empresa.pampaservers.com/api/clientes/search/cuit?q=20-12345678-9" \
  -H "X-API-Key: TU_API_KEY"
```

```bash
curl -X GET "https://empresa.pampaservers.com/api/clientes/search/cuit?q=CLI001" \
  -H "X-API-Key: TU_API_KEY"
```

Query params:

- `q`, `cuit` o `external_id`: CUIT/CUIL o ID externo del cliente.

Respuesta (exacta):

```jsonc
{
  "ok": true,
  "found": true,
  "exact": true,
  "match_by": "external_id",
  "cliente": {
    "id": "67a...",
    "cuit": "20123456789",
    "cuit_display": "20-12345678-9",
    "external_id": "CLI001",
    "razon_social": "Supermercado La Esquina S.R.L.",
    "telefono": "2604123456",
    "tiktok_user": "laesquina_oficial",
    "tiktok_users": ["laesquina_oficial", "laesquina.ventas"],
    "pickup_in_store": false,
    "default_transporte": null,
    "pickup_persons": []
  },
  "grupos_activos": [
    {
      "id": "68b...",
      "short_id": 1024,
      "status": "open",
      "dispatch_status": "pending_payment",
      "dispatch_status_label": "Pendiente de pago",
      "payment_status": "parcial",
      "has_partial_payment": true,
      "pickup_in_store": false,
      "minimum_ars": 50000,
      "skip_minimum": false,
      "minimum_reached": true,
      "totals": {
        "total_ars": 78500,
        "paid_ars": 30000,
        "missing_to_minimum_ars": 0,
        "missing_to_pay_ars": 48500,
        "ticket_count": 3
      },
      "ready_at": null,
      "dispatched_at": null,
      "created_at": "2026-07-01T14:22:00.000Z",
      "updated_at": "2026-07-08T10:05:00.000Z"
    }
  ],
  "grupos_activos_count": 1
}
```

Notas:

- El campo `match_by` indica si se encontró por `"cuit"` o `"external_id"`.
- Si el CUIT es parcial, devuelve coincidencias parciales en `items[]` con `exact: false` (sin `grupos_activos`).
- Si no encuentra nada: `{ "ok": true, "found": false, "items": [], "count": 0 }`.
- `grupos_activos`: resumen de los grupos de pedidos del cliente que NO están finalizados (`closed`) ni cancelados. Incluye estado del pipeline (`dispatch_status` + label legible), estado de pago (`payment_status`: `sin_pagos` | `parcial` | `pagado`), si alcanzó el mínimo de compra (`minimum_reached` / `missing_to_minimum_ars`) y totales. Ordenados del más reciente al más viejo.
- Para el detalle completo de un grupo (pedidos incluidos), usar `GET /api/grupos/:id` con el `id` o `short_id` del resumen.
- Los mismos campos `grupos_activos` y `grupos_activos_count` se incluyen también en las búsquedas por teléfono y por TikTok cuando devuelven UN cliente.


<a id="sec-clientes-buscar-telefono"></a>

### Clientes: Buscar por teléfono

Busca un cliente por número de teléfono entre **todos sus teléfonos registrados**. Acepta números argentinos locales completos, con prefijo, con `+` o con `@c.us`. Requiere `X-API-Key`.

```bash
curl -X GET "https://empresa.pampaservers.com/api/clientes/search/phone?q=3434802909" \
  -H "X-API-Key: TU_API_KEY"
```

```bash
curl -X GET "https://empresa.pampaservers.com/api/clientes/search/phone?q=5493434802909@c.us" \
  -H "X-API-Key: TU_API_KEY"
```

Formatos aceptados:

- Local argentino: `3434802909`
- Con prefijo: `5493434802909`
- Con +: `+5493434802909` (en una URL, codificar `+` como `%2B`)
- Con @c.us: `5493434802909@c.us`

Multi-teléfono: Un cliente puede tener múltiples teléfonos. El campo `telefono` es el principal, y el array `phones` contiene todos los números normalizados. La búsqueda recorre **todos** los teléfonos del cliente.

Notas:

- Esta búsqueda compara teléfonos; no resuelve identificadores `@lid`. Si partís de un LID, usá el número real asociado (`wa_chat_id`) obtenido por la integración de WhatsApp.
- La respuesta incluye `grupos_activos` y `grupos_activos_count`: resumen de los grupos de pedidos NO finalizados del cliente (mismo formato que en la búsqueda por CUIT).


<a id="sec-clientes-buscar-tiktok"></a>

### Clientes: Buscar por usuario de TikTok

Busca clientes por su usuario de TikTok. El backend normaliza el término: acepta `@usuario`, `usuario` o la URL completa (`https://tiktok.com/@usuario`) y matchea contra `tiktok_users`. También acepta `?q=` para una búsqueda general (razón social, CUIT, DNI, email, teléfono y TikTok). Requiere `X-API-Key`.

```bash
curl -X GET "https://empresa.pampaservers.com/api/clientes/search?tiktok=@laesquina_oficial" \
  -H "X-API-Key: TU_API_KEY"
```

```bash
curl -X GET "https://empresa.pampaservers.com/api/clientes/search?tiktok=https://www.tiktok.com/@laesquina_oficial" \
  -H "X-API-Key: TU_API_KEY"
```

Query params:

- `tiktok`: usuario de TikTok (con o sin `@`, o URL completa).
- `q`: búsqueda general (alternativa a `tiktok`).
- `include_inactive`: `1|0` (default `0`).

Respuesta:

```jsonc
// 1 coincidencia → "cliente"; varias → "items"
{
  "ok": true,
  "found": true,
  "cliente": {
    "id": "67a...",
    "razon_social": "Supermercado La Esquina S.R.L.",
    "tiktok_user": "laesquina_oficial",
    "tiktok_users": ["laesquina_oficial", "laesquina.ventas"],
    "cuit": "20123456789",
    "pickup_in_store": false
  }
}
```

Notas:

- Con varias coincidencias devuelve `{ "ok": true, "found": true, "items": [...], "count": N }` (sin `grupos_activos`).
- Con UNA coincidencia incluye además `grupos_activos` y `grupos_activos_count` (grupos de pedidos NO finalizados, mismo formato que en la búsqueda por CUIT).
- Sin coincidencias: `{ "ok": true, "found": false, "items": [], "count": 0 }`.
- El listado general (`GET /api/clientes/list`, ahora paginado con `skip`/`limit`) y `GET /api/clientes?q=` también buscan por TikTok.


<a id="sec-clientes-ficha"></a>

### Clientes: Ficha completa (consolidada)

Devuelve, en UNA sola llamada, todo lo que muestra la ficha del cliente en el panel: datos del cliente, cuenta corriente (con movimientos), pedidos, grupos de pedidos, créditos reembolsables, personas que retiran e historial de cambios. Requiere `X-API-Key`.

```bash
curl -X GET "https://empresa.pampaservers.com/api/clientes/{CLIENTE_ID}/ficha" \
  -H "X-API-Key: TU_API_KEY"
```

Respuesta:

```jsonc
{
  "ok": true,
  "cliente": { "id": "67a...", "razon_social": "...", "tiktok_users": [...], "pickup_persons": [...] },
  "cuenta_corriente": {
    "saldo": -15000,           // firmado: <0 = a favor, >0 = debe
    "credito_a_favor": 15000,  // crédito disponible (>= 0)
    "debe": 0,
    "pendiente_cobrar": 15000, // total de pedidos pendientes sin cobrar
    "total_pagado": 30000,
    "currency": "ARS",
    "movimientos": [
      {
        "id": "m1...", "type": "invoice", "status": "pending",
        "amount": 15000, "ticket_id": "ped1...",
        "ticket_summary": { "short_id": "ABC123", "remaining_ars": 15000, "payment_status": "pendiente_pago" },
        "performed_by_name": "Vendedor 1"
      }
    ]
  },
  "pedidos": [ { "id": "ped1...", "payload": { "payment_status": "pendiente_pago" } } ],
  "pedidos_count": 1,
  "grupos": [ { "id": "grp1...", "status": "open" } ],
  "grupos_count": 1,
  "refundable_credits": [],
  "refundable_total_ars": 0,
  "pickup_persons": [ { "id": "p1...", "name": "Juan Pérez", "is_default": true } ],
  "history": [ { "id": "h1...", "changed_at": "2026-02-13T10:30:00Z", "changes": [] } ]
}
```

Notas:

- `saldo` es el saldo ASENTADO: NO incluye las facturas de pedidos pendientes. Por eso un cliente con crédito y un pedido pendiente sigue mostrando su `credito_a_favor` intacto.
- `pendiente_cobrar` = suma de (factura − pagos parciales) de los pedidos aún no cobrados.
- `movimientos` incluye pending/completed/cancelled, ordenados por fecha descendente.
- Ver la sección `Saldo a favor y cobro` para entender el flujo de crédito.


<a id="sec-clientes-cuenta-pdf"></a>

### Clientes: PDF cliente (PDF en base64)

Genera en el servidor el mismo documento que el botón **"PDF cliente"** del informe rápido del panel (Ctrl+Shift+H): productos de bolsas pendientes de pasar a despacho (consolidados con cantidad, precio unitario y subtotal), descuentos aplicados, pagos registrados y el **total a cobrar**. No incluye bolsas ya en despacho. Lo devuelve **en base64**, listo para reenviar por WhatsApp o email desde una integración (n8n, agente IA, etc.). Requiere `X-API-Key` o sesión.

```bash
curl -X GET "https://empresa.pampaservers.com/api/clientes/{CLIENTE_ID}/cuenta/pdf" \
  -H "X-API-Key: TU_API_KEY"
```

Query params:

- `include_saldo`: `1`/`true` para incluir el saldo en cuenta en el total a cobrar (resta el crédito a favor o suma la deuda pendiente). Equivale a responder "Sí" al cartel "¿Desea incluir el saldo en cuenta?" del panel. Default: no se incluye.

Con saldo en cuenta incluido:

```bash
curl -X GET "https://empresa.pampaservers.com/api/clientes/{CLIENTE_ID}/cuenta/pdf?include_saldo=1" \
  -H "X-API-Key: TU_API_KEY"
```

Respuesta:

```jsonc
{
  "ok": true,
  "filename": "cuenta-Supermercado_La_Esquina-2026-07-09.pdf",
  "content_type": "application/pdf",
  "size_bytes": 4425,
  "include_saldo": false,
  "cuenta_corriente": {
    "saldo": -15000,
    "credito_a_favor": 15000,
    "debe": 0,
    "pendiente_cobrar": 48500,
    "total_pagado": 130000,
    "currency": "ARS"
  },
  "pdf_base64": "JVBERi0xLjMKJf..."
}
```

Notas:

- Incluye los pedidos del cliente (pendientes de pago, con pago parcial o pagados) cuyas bolsas todavía no pasaron a despacho (`pending_minimum`, `pending_payment`, `awaiting_dispatch`). Excluye bolsas ya en despacho (`ready`/`processing`) y las despachadas/cerradas — el mismo criterio que usa el panel.
- Con `include_saldo=1`: el saldo a favor se resta del total (y si lo supera, el total queda en $0 y se agrega la línea "Saldo a favor remanente"); la deuda pendiente se suma. Es información impresa: no modifica la cuenta ni los pedidos.
- Para enviarlo por WhatsApp con registro en el chat: pasar `pdf_base64` y `filename` directo a `POST /api/outbox/register` con el campo `file` (ver la sección Mensajes).
- Para adjuntarlo en otros flujos: decodificar `pdf_base64` a binario con el `filename` sugerido. En n8n usar el nodo `Move Binary Data` / `Convert to File` con encoding base64.
- `404 not_found` si el cliente no existe; `400 invalid_id` si el id no es un ObjectId válido.


<a id="sec-clientes-agregar-telefono"></a>

### Clientes: Agregar teléfono

Agrega un número de teléfono adicional a un cliente existente. Hay dos endpoints disponibles: por **ID del cliente** (sesión con rol admin/administrativo) o por **CUIT** (API externa con `X-API-Key`).

Por ID del cliente:

```bash
curl -X POST "https://empresa.pampaservers.com/api/clientes/{CLIENTE_ID}/phones" \
  -H "Content-Type: application/json" \
  -d '{
    "telefono": "2604999888",
    "phone_country": "549"
  }'
```

Por CUIT del cliente:

```bash
curl -X POST "https://empresa.pampaservers.com/api/clientes/add-phone-by-cuit" \
  -H "Content-Type: application/json" \
  -H "X-API-Key: TU_API_KEY" \
  -d '{
    "cuit": "20-12345678-9",
    "telefono": "2604999888",
    "phone_country": "549"
  }'
```

| Campo | Tipo | Req. | Descripción |
| --- | --- | --- | --- |
| `telefono` | string | Sí | Teléfono real a agregar: local argentino, con prefijo o `@c.us`. Un `@lid` no se guarda como teléfono; usá su número real asociado. |
| `phone_country` | string | No | Prefijo de país (default: "549"). |
| `cuit` | string | Sí\* | Solo para `/api/clientes/add-phone-by-cuit`. CUIT del cliente. |

Respuestas posibles:

- `200`: Teléfono agregado. Devuelve el cliente actualizado.
- `409`: `phone_already_exists` — Ese número ya está registrado.
- `404`: Cliente no encontrado.
- `400`: `telefono_required` — No se envió el teléfono.


<a id="sec-clientes-quitar-telefono"></a>

### Clientes: Quitar teléfono

Quita un número de teléfono de un cliente. Si se quita el teléfono principal, el siguiente en la lista pasa a ser el principal.

```bash
curl -X POST "https://empresa.pampaservers.com/api/clientes/{CLIENTE_ID}/phones/remove" \
  -H "Content-Type: application/json" \
  -d '{
    "telefono": "2604999888"
  }'
```

Respuestas posibles:

- `200`: Teléfono eliminado. Devuelve el cliente actualizado.
- `404`: `phone_not_found` — Ese número no está registrado.


<a id="sec-clientes-crear"></a>

### Clientes: Crear

Crea un nuevo cliente. El campo `external_id` es opcional y permite sincronizar con sistemas externos. Requiere login con rol `admin` o `administrativo`.

```bash
curl -X POST "https://empresa.pampaservers.com/api/clientes" \
  -H "Content-Type: application/json" \
  -d '{
    "razon_social": "Supermercado La Esquina S.R.L.",
    "cuit": "20-12345678-9",
    "external_id": "CLI001",
    "condicion_iva": "Responsable Inscripto",
    "telefono": "2604123456",
    "email": "contacto@empresa.com",
    "tiktok_users": ["laesquina_oficial", "laesquina.ventas"],
    "localidad": "San Rafael",
    "direccion": "Calle 123",
    "provincia": "Mendoza",
    "notas": "Cliente preferencial",
    "pickup_in_store": false,
    "default_transporte_id": "672abc1234567890abcdef12",
    "pickup_persons": [
      { "name": "Juan Pérez", "dni": "30123456", "telefono": "2604111222", "is_default": true },
      { "name": "María Gómez", "dni": "32987654" }
    ]
  }'
```

Campos:

- `razon_social` (obligatorio): Nombre o razón social.
- `cuit`: CUIT/CUIL (único, opcional).
- `external_id`: ID de sistema externo (único, opcional).
- `condicion_iva`: Responsable Inscripto, Monotributo, Exento, Consumidor Final, No Responsable.
- `telefono`: Número(s) separados por coma.
- `tiktok_users`: array de usuarios de TikTok (recomendado). Acepta también una sola string con separadores `,` `;` o saltos de línea. Soporta `@usuario`, `usuario` y URLs `tiktok.com/@usuario`. Máx. 20 por cliente.
- `tiktok_user` *(legacy)*: string con un único usuario. Se mantiene por compatibilidad; si enviás `tiktok_users`, este campo se ignora.
- `email`, `localidad`, `direccion`, `provincia`, `notas`: opcionales.
- `pickup_in_store` *(opcional)*: `true` si el cliente retira en local. Default `false`. Se puede tildar/destildar al crear cada pedido.
- `default_transporte_id` *(opcional)*: ObjectId de un transporte (`/api/transportes`). Se persiste como snapshot en `default_transporte` y se autoselecciona en el formulario de pedidos. Mandar `null` o `""` para borrar.
- `pickup_persons` *(opcional)*: array (máx. 20) de personas autorizadas a retirar. Cada item: `{ id?, name (req), dni?, telefono?, notes?, is_default? }`. Como mucho una puede tener `is_default: true` (las demás se desmarcan automáticamente).

Errores:

- `409`: `cuit_duplicado` o `external_id_duplicado`.
- `400`: `razon_social_required`.


<a id="sec-clientes-editar"></a>

### Clientes: Editar

Edita un cliente existente. Es una actualización **parcial**: sólo se modifican los campos que envíes en el cuerpo; los que no mandes **conservan su valor anterior**. Se identifica al cliente por su `id` en la URL. Requiere `X-API-Key` (o sesión web desde el panel).

Usá el método **PUT**. El `{CLIENTE_ID}` es el `id` que devuelven los endpoints de búsqueda/ficha (por ejemplo, `67a0c1...`).

```bash
curl -X PUT "https://empresa.pampaservers.com/api/clientes/{CLIENTE_ID}" \
  -H "X-API-Key: TU_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "razon_social": "Supermercado La Esquina S.A.",
    "email": "nuevo@laesquina.com",
    "localidad": "San Rafael",
    "direccion": "Av. Mitre 456",
    "condicion_iva": "Responsable Inscripto",
    "pickup_in_store": true,
    "default_transporte_id": "672abc1234567890abcdef12"
  }'
```

Ejemplo: cambiar solo los usuarios de TikTok (el resto queda igual):

```bash
curl -X PUT "https://empresa.pampaservers.com/api/clientes/{CLIENTE_ID}" \
  -H "X-API-Key: TU_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "tiktok_users": ["laesquina_oficial", "laesquina.mayorista"] }'
```

| Campo | Tipo | Descripción |
| --- | --- | --- |
| `razon_social` | string | Nombre o razón social. No puede quedar vacío. |
| `cuit` | string | CUIT/CUIL (con o sin guiones). Único. Vacío lo borra. |
| `dni` | string | DNI (solo dígitos). Vacío lo borra. |
| `external_id` | string | ID de sistema externo. Único. Vacío lo borra. |
| `email` | string | Correo de contacto. |
| `telefono` | string | Teléfono principal. Se combina con `phone_country` (default 549). |
| `tiktok_users` | array | Reemplaza la lista de usuarios de TikTok (acepta `@usuario`, `usuario` o URL). Máx. 20. |
| `localidad` / `direccion` / `provincia` / `codigo_postal` | string | Datos de domicilio. |
| `condicion_iva` | string | Responsable Inscripto, Monotributo, Exento, etc. |
| `notas` | string | Notas internas (máx. 1000). |
| `is_active` | boolean | Activar/desactivar el cliente. |
| `pickup_in_store` | boolean | Retira en local por defecto. |
| `pickup_persons` | array | Reemplaza la lista de personas que retiran (máx. 20). Cada item: `{ name (req), dni?, telefono?, notes?, is_default? }`. |
| `default_transporte_id` | ObjectId | Transporte preferido. `null` o `""` lo borra. |

Respuesta:

```jsonc
{
  "ok": true,
  "cliente": {
    "id": "67a0c1...",
    "razon_social": "Supermercado La Esquina S.A.",
    "email": "nuevo@laesquina.com",
    "tiktok_users": ["laesquina_oficial", "laesquina.mayorista"],
    "pickup_in_store": true,
    "is_active": true
  }
}
```

Notas:

- **Parcial:** mandá solo los campos que querés cambiar. Para **borrar** CUIT, DNI, ID externo o transporte, enviá ese campo en vacío (`""` o `null`).
- `tiktok_users` y `pickup_persons` **reemplazan** la lista completa (no agregan). Para sumar un teléfono sin pisar los existentes, usá los endpoints de "Agregar teléfono".
- El cambio se registra en el **historial** del cliente (visible en la ficha) con el usuario dueño de la API Key como autor.
- Los datos editados se **propagan** automáticamente a los pedidos abiertos del cliente (snapshot del cliente en el ticket).
- Errores: `404 not_found` (no existe), `400 razon_social_required`, `409 cuit_duplicado` / `external_id_duplicado` (ya existe en otro cliente).


<a id="sec-clientes-importar"></a>

### Clientes: Importar Excel

Importa clientes desde un archivo Excel (.xlsx / .xls). Si el `external_id` o CUIT ya existe, actualiza los datos del cliente. Devuelve un stream SSE con progreso. Requiere login con rol `admin` o `administrativo`.

```bash
curl -X POST "https://empresa.pampaservers.com/api/clientes/import" \
  -F "file=@clientes.xlsx"
```

Formato del Excel:

| Col | Campo | Ejemplo |
| --- | --- | --- |
| A | ID Externo | CLI001 |
| B | Razón Social \* | Supermercado La Esquina |
| C | CUIT | 20-12345678-9 |
| D | Teléfono | 2604123456 |
| E | Email | contacto@empresa.com |
| F | Localidad | San Rafael |
| G | Dirección | Av. San Martín 1540 |
| H | Provincia | Mendoza |
| I | Condición IVA | Responsable Inscripto |

Notas:

- La Razón Social (col B) es obligatoria. Filas sin razón social se ignoran.
- Si el `external_id` ya existe, actualiza. Si no pero el CUIT coincide, también actualiza.
- Devuelve SSE con eventos `start`, `progress` y `done` con contadores de creados, actualizados, sin cambios y errores.


<a id="modulo-3"></a>

## Mensajes

<a id="sec-outbox-register"></a>

### Mensajes: Encolar salida (Outbox)

Guarda un mensaje para enviar. El worker lo enviará respetando el intervalo configurado (cola FIFO por número). El mensaje queda registrado en el historial y es visible en el chat de `/tickets`.

```bash
curl -X POST "https://empresa.pampaservers.com/api/outbox/register" \
  -H "Content-Type: application/json" \
  -H "X-API-Key: TU_API_KEY" \
  -d '{
    "number": "3434802909",
    "message": "¡Perfecto! Te paso los pasos…",
    "is_preventista": true
  }'
```

**Con archivo adjunto** (PDF, imagen, audio, video, etc.): además del texto podés adjuntar UN archivo. El worker lo envía por WAHA con el endpoint correcto según el tipo (`sendFile` / `sendImage` / `sendVideo` / `sendVoice`) y el adjunto queda guardado en el historial: se ve en el chat de /tickets como cualquier archivo enviado desde el panel. Con adjunto, `message` es opcional y funciona como caption.

```bash
curl -X POST "https://empresa.pampaservers.com/api/outbox/register" \
  -H "Content-Type: application/json" \
  -H "X-API-Key: TU_API_KEY" \
  -d '{
    "number": "5493434802909@c.us",
    "message": "Te paso el comprobante de tu pedido",
    "file": {
      "mimetype": "application/pdf",
      "filename": "cuenta-cliente.pdf",
      "data": "JVBERi0xLjMKJf..."
    }
  }'
```

Formatos aceptados para el archivo (usar UNO):

- `file`: objeto estilo WAHA `{ mimetype, filename, data }` con `data` en base64 (también acepta `{ url }`). Recomendado: es el mismo objeto que ya se arma para `sendFile` de WAHA, migrar es cambiar la URL.
- `file_base64` + `filename` + `mimetype`: campos planos con el base64 directo (acepta data-URI `data:application/pdf;base64,...`).
- `file_url`: URL http(s) pública; el servidor la descarga al registrar.
- `multipart/form-data`: campo binario `file` + los campos `number`/`message` normales (máx 50 MB).

Ejemplo multipart (archivo binario, sin base64):

```bash
curl -X POST "https://empresa.pampaservers.com/api/outbox/register" \
  -H "X-API-Key: TU_API_KEY" \
  -F "number=+5493434802909" \
  -F "message=Te paso el comprobante de tu pedido" \
  -F "file=@cuenta-cliente.pdf;type=application/pdf"
```

Respuesta:

```jsonc
{
  "ok": true,
  "id": "6650f1a2...",
  "phone_base": "3434802909",
  "is_preventista": false,
  "file": {
    "filename": "cuenta-cliente.pdf",
    "mimetype": "application/pdf",
    "size": 4425,
    "url": "/api/chat/local-media?name=ab12cd34....pdf"
  },
  "created_at": "2026-07-21T23:59:00Z",
  "created_at_local": "2026-07-21T20:59:00-03:00"
}
```

Notas:

- Acepta `number` o `phone`; y `message`, `text` o `caption`.
- Acepta números argentinos locales completos: `3434802909` se prepara como `5493434802909` con el país predeterminado Argentina. También acepta `+5493434802909`, `5493434802909@c.us` o un `@lid` resoluble. Ver [normalización de teléfonos](https://kypmayorista.pampaservers.com/api-doc#sec-phone).
- Mapeo a WAHA según el mimetype: `image/*` → `sendImage`, `video/*` → `sendVideo`, `audio/*` → `sendVoice`, resto (PDF, Excel, etc.) → `sendFile`. Si el engine rechaza video/voz, cae automáticamente a `sendFile`.
- El archivo se persiste en el disco del sistema al registrar: aunque WAHA purgue sus archivos temporales, el adjunto sigue visible en el chat de /tickets.
- Si el base64/URL del archivo es inválido responde `400 invalid_file` (con `detail`) y no encola nada. `400 message_or_file_required` si no viene ni texto ni archivo.
- Encadenado típico n8n: `GET /api/clientes/{ID}/cuenta/pdf` → tomar `pdf_base64` y `filename` → `POST /api/outbox/register` con `file: { mimetype: "application/pdf", filename, data: pdf_base64 }`. Así el PDF se envía Y queda registrado en el historial del chat (a diferencia de pegarle directo a la API de WAHA, que no deja registro).
- `is_preventista` (opcional, boolean) — si es `true`, el worker usa el tiempo de espera entre envíos configurado para preventistas en lugar del global.


<a id="sec-outbox-estado"></a>

### Outbox: Estado

Consulta los mensajes encolados/enviados.

```bash
curl -X GET "https://empresa.pampaservers.com/api/outbox/status?status=pending&number=3434802909" \
  -H "X-API-Key: TU_API_KEY"
```

Notas:

- Cada item incluye `file` con `{ filename, mimetype, size, url }` si el mensaje se registró con archivo adjunto, o `null` si es de texto.
- `status`: `pending` (en cola), `processing` (enviándose), `success` (enviado) o `error` (con el detalle en `error`).


<a id="sec-mensajes-registrar"></a>

### Mensajes: Registrar

Guarda un mensaje recibido asociado a un número. Acepta números argentinos locales completos, números internacionales con `+`, identificadores `@c.us` o un identificador de WhatsApp `@lid`. Si llega un `@lid`, usa el mapeo guardado o consulta WAHA (`/lids/{lid}`) para obtener el `@c.us` real, conserva ambos valores y marca el mensaje como `is_lead=true`.

```bash
curl -X POST "https://empresa.pampaservers.com/api/messages/register" \
  -H "Content-Type: application/json" \
  -H "X-API-Key: TU_API_KEY" \
  -d '{
    "number": "68260267573249@lid",
    "message": "Hola, necesito ayuda",
    "is_preventista": true
  }'
```

Notas:

- `is_preventista` (opcional, boolean) — si es `true`, el worker procesa el mensaje usando el tiempo de espera de entrada configurado para preventistas (más rápido que el global).


<a id="sec-mensajes-chequear"></a>

### Mensajes: Chequear

Devuelve `allow=true` si el último mensaje del número supera el tiempo configurado en tu perfil. Si `allow=true`, también borra el historial de ese número. Podés consultar por el número real o por un `@lid`; en este último caso se resuelve el contacto real automáticamente.

```bash
curl -X POST "https://empresa.pampaservers.com/api/messages/check?number=68260267573249@lid" \
  -H "X-API-Key: TU_API_KEY"
```

```bash
curl -X POST "https://empresa.pampaservers.com/api/messages/check" \
  -H "Content-Type: application/json" \
  -H "X-API-Key: TU_API_KEY" \
  -d '{
    "number": "5493434802909@c.us"
  }'
```

Notas:

- Respuesta cuando no se cumple el tiempo: incluye `history` con todos los mensajes guardados para ese número.
- Preventistas: si todos los mensajes pendientes del número tienen `is_preventista=true`, el chequeo usa el tiempo de espera configurado para preventistas en lugar del global.


<a id="sec-chat-inbox"></a>

### Chat (Tickets): Registrar ENTRANTE (texto / media)

Endpoint para persistir mensajes entrantes (lo que el usuario escribe) y que luego el chat de `/tickets` los lea desde la base. Soporta texto, imagen, audio, documento, etc. Acepta `@c.us` o `@lid`.

**Importante:** este endpoint guarda historial para Tickets y **NO** afecta la cola de mensajes hacia IA (`/api/messages/register`).

```bash
curl -X POST "https://empresa.pampaservers.com/api/chat/inbox/register" \
  -H "Content-Type: application/json" \
  -H "X-API-Key: TU_API_KEY" \
  -d '{
    "chat_id": "68260267573249@lid",
    "type": "image",
    "body": "Foto del modem",
    "external_id": "waha:msg_123",
    "timestamp": 1737600000,
    "media": {
      "url": "https://waha.pampaservers.com/api/files/SESSION/FILE",
      "mimetype": "image/jpeg",
      "filename": "modem.jpg"
    }
  }'
```

Notas:

- `chat_id` también puede enviarse como `number` o `phone`.
- Si ya conocés el chat real, podés pasar `wa_chat_id` como hint para evitar consultas extra.
- `external_id` es opcional, pero recomendado para idempotencia (reintentos del webhook).


<a id="modulo-4"></a>

## Email-input (drip hacia WhatsApp)

<a id="sec-email-input-flujo"></a>

### Email-input: cómo funciona la cola intermedia

Las respuestas generadas por IA a emails entrantes (flujo n8n → análisis → respuesta) se envían al cliente por **WhatsApp**, no por email. Como estos mensajes son proactivos (el cliente nunca escribió por WhatsApp), si los empujamos al OUTBOX a ritmo de chat, **WAHA nos bloquea** por comportamiento tipo bot.

Por eso existen `/api/messages/email-input/*`. Estos endpoints encolan los mensajes en una tabla intermedia (`email_input_queue`) y un worker los libera **lentamente** al OUTBOX normal respetando la config de drip del panel (`Perfil → Configuración de mensajes → Drip email-input`).

Notas:

- **1.** n8n / tu integración llama a `POST /api/messages/email-input/register` con uno o N mensajes.
- **2.** Los mensajes quedan en estado `queued`.
- **3.** El worker de drip toma `email_drip_batch_size` mensajes cada `random(email_drip_min_seconds..email_drip_max_seconds)` segundos y los libera al OUTBOX (`source="email_input"`), dejándolos en estado `released`.
- **4.** El worker del OUTBOX los envía a WhatsApp con su espera propia (`send_wait_seconds`) y simulación de tipeo normal.
- Mientras están `queued` podés cancelar con `POST /api/messages/email-input/cancel` (por `ids`, `order_id` o `email_batch_id`).
- Monitoreo en vivo: `Perfil → Monitor → Email (drip)`. También podés consultar `GET /api/messages/email-input/status`.
- El panel también permite configurar ventanas horarias (`email_drip_schedule_enabled` + `email_drip_schedule_slots`) para que el drip **sólo libere** durante horas comerciales.


<a id="sec-email-input-register"></a>

### Email-input: Encolar respuesta para envío lento

Registra un mensaje (o un lote vía `items`) en la cola intermedia. **No envía ni encola al OUTBOX directamente**: el worker de drip se encarga según la config del panel.

```bash
curl -X POST "https://empresa.pampaservers.com/api/messages/email-input/register" \
  -H "Content-Type: application/json" \
  -H "X-API-Key: TU_API_KEY" \
  -d '{
    "number": "+5492604111222",
    "message": "Hola! Recibimos tu pedido por email. Confirmanos el domicilio para envío.",
    "order_id": "65f3d6a1b2c9e4001a123abc",
    "email_batch_id": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "meta": { "email_subject": "Pedido 12345", "from": "cliente@mail.com" }
  }'
```

```bash
curl -X POST "https://empresa.pampaservers.com/api/messages/email-input/register" \
  -H "Content-Type: application/json" \
  -H "X-API-Key: TU_API_KEY" \
  -d '{
    "items": [
      { "number": "+5492604111222", "message": "Respuesta 1", "order_id": "o1" },
      { "number": "+5492604333444", "message": "Respuesta 2", "order_id": "o2" }
    ]
  }'
```

Notas:

- `number` (o `phone`) acepta `+`, `@c.us` o `@lid` igual que el resto de la API. Se normaliza y, si es `@lid`, se resuelve vía WAHA para obtener `phone_base`/`wa_chat_id` y guardar los dos.
- `message` (o `text`) es el texto final que le llegará al cliente por WhatsApp.
- `order_id`, `email_batch_id`, `related_batch_id` y `meta` son opcionales pero recomendados — sirven para buscar/cancelar por lote (p.ej. cuando un email genera varios WhatsApps a distintos destinatarios).
- Modo bulk (`items`): hasta 500 por request. Respuesta incluye `accepted`, `rejected` y el resultado individual.
- Respuesta simple: `{ ok, id, phone_base, status:"queued", created_at, order_id, email_batch_id }`


<a id="sec-email-input-status"></a>

### Email-input: Ver cola + estado del drip

Devuelve los documentos encolados + los conteos por estado + el estado del worker (`next_drip_at`, `last_released_at`, config activa). Útil para dashboards e integraciones.

```bash
curl -X GET "https://empresa.pampaservers.com/api/messages/email-input/status?status=queued&order_id=65f3d6a1b2c9e4001a123abc" \
  -H "X-API-Key: TU_API_KEY"
```

Notas:

- Filtros opcionales: `status` (`queued|releasing|released|cancelled`), `number`/`phone`, `order_id`, `email_batch_id`, `limit` (default 200, máx 500).
- Retorna también el bloque `drip` con `enabled`, `min_seconds`, `max_seconds`, `batch_size`, `next_drip_at`, `last_released_at`, `last_released_count`.
- Para monitor en vivo de la UI usar `GET /api/profile/email-queue/status.json` (requiere sesión, pagina y emite eventos SSE en `/api/messages/events` con `scope="email_queue"`).


<a id="sec-email-input-cancel"></a>

### Email-input: Cancelar mensajes encolados

Marca como `cancelled` todos los mensajes que aún estén en estado `queued`. Los que ya pasaron al OUTBOX (`released`) no se tocan: para esos usar las acciones masivas del monitor (scope `output`).

```bash
curl -X POST "https://empresa.pampaservers.com/api/messages/email-input/cancel" \
  -H "Content-Type: application/json" \
  -H "X-API-Key: TU_API_KEY" \
  -d '{
    "order_id": "65f3d6a1b2c9e4001a123abc",
    "reason": "El cliente canceló el pedido antes de responder"
  }'
```

Notas:

- Selector excluyente (uno de los tres): `ids` (array de `_id`), `order_id`, o `email_batch_id`.
- `reason` es opcional — se guarda en el campo `error` del documento para auditoría.
- Respuesta: `{ ok, cancelled: N }`


<a id="modulo-5"></a>

## Horarios

<a id="sec-open-now"></a>

### Horarios: estado inmediato

Devuelve si el local está abierto "en este momento". Respeta la zona horaria configurada en el perfil (muestra `timezone` y `now_local` en esa TZ).

```bash
curl -X GET "https://empresa.pampaservers.com/api/open-now"
```

Respuesta:

```jsonc
{
  "ok": true,
  "open": true,
  "until": "23:00",
  "day_index": 4,
  "now_local": "2025-02-17T21:05:12-03:00",
  "timezone": "America/Argentina/Buenos_Aires"
}
```


<a id="sec-opening-status"></a>

### Horarios: próximos días

Lista el estado de hoy y los próximos días (franjas configuradas, extensión de noche, y si el local está abierto ahora). No requiere API Key.

```bash
curl -X GET "https://empresa.pampaservers.com/api/opening-status"
```

Respuesta:

```jsonc
{
  "ok": true,
  "timezone": "America/Argentina/Buenos_Aires",
  "today": {
    "day": "Viernes",
    "estado": "abierto",
    "open_now": true,
    "open_until": "23:00",
    "horarios": { "franja1": "10:00 - 14:00", "franja2": "19:00 - 23:00" },
    "night_extend": { "enabled": true, "until": "02:00" }
  },
  "nextdays": [
    { "day": "Sábado", "estado": "abierto", "horarios": { "franja1": "12:00 - 15:00", "franja2": "20:00 - 23:59" }, "night_extend": { "enabled": false, "until": "" } },
    { "day": "Domingo", "estado": "cerrado", "horarios": { "franja1": "-- --", "franja2": "-- --" }, "night_extend": { "enabled": false, "until": "" } }
  ]
}
```

Notas:

- `open_now` considera la extensión de noche (si está activa, el día anterior sigue "abierto" entre 00:00 y la hora configurada).
- Los horarios se guardan por día en Perfil → Horarios. Máximo dos franjas por día.


<a id="modulo-6"></a>

## Referencia

<a id="sec-phone"></a>

### Normalización de teléfonos

Los **números argentinos locales completos** (característica + número, diez dígitos) se aceptan sin código de país. Con Argentina como país predeterminado (`549`), `3434802909` se prepara para WhatsApp como `5493434802909`. El `34` inicial pertenece al número argentino y **se conserva completo**.

La misma normalización se usa en la API de mensajes y outbox, el WhatsApp integrado, el chat de `/tickets` y los envíos de los workers. Los números que empiezan con `2604` mantienen el mismo comportamiento.

| Entrada | phone\_base | Teléfono completo para WAHA |
| --- | --- | --- |
| `3472589599` | `3472589599` | `5493472589599` |
| `3434802909` | `3434802909` | `5493434802909` |
| `3416149825` | `3416149825` | `5493416149825` |
| `9 341 389 6624` | `3413896624` | `5493413896624` |
| `2604123456` | `2604123456` | `5492604123456` |

Notas:

- También acepta espacios, guiones y paréntesis; el cero de área (`03434802909`) y el `9` móvil inicial (`9 343 480 2909`) no se duplican al completar `549`.
- Podés enviar el teléfono internacional completo: `+5493434802909`, `005493434802909` o `5493434802909@c.us`. Los números internacionales completos conservan su código de país.
- En los endpoints que documentan `country_prefix`, podés enviar `country_prefix: "549"` y `telefono/phone: "3434802909"`. Para outbox basta con `number: "3434802909"`.
- `phone_base` conserva la característica y el número nacional, sin país. El teléfono completo se usa para `wa_chat_id`, por ejemplo `5493434802909@c.us`.
- Un `@lid` es un identificador de WhatsApp, no un teléfono: sus dígitos no se recortan ni reciben `549`. Se busca su asociación con el número real en los datos guardados o en WAHA; el `@lid` queda en `lead_chat_id` y el número real en `wa_chat_id`. Cuando hay un LID asociado, se usa como destino del chat.
- `/api/outbox/register`, `/api/messages/register` y `/api/messages/check` requieren resolver el número real y devuelven un error si no pueden. El chat integrado y `/api/chat/inbox/register` pueden conservar un LID sin número resuelto.


<a id="sec-alerts"></a>

### Alertas: consultar activas

Devuelve si hay alertas vigentes y el listado de alertas activas (título, descripción y fecha).

```bash
curl -X GET "https://empresa.pampaservers.com/api/alerts" \
  -H "X-API-Key: TU_API_KEY"
```

Respuesta:

```jsonc
{
  "ok": true,
  "has_active": true,
  "alerts": [
    {
      "id": "676abc...",
      "titulo": "Corte de servicio en zona centro",
      "descripcion": "Estamos trabajando...",
      "created_at": "2025-08-25T22:15:00.000Z"
    }
  ]
}
```


<a id="sec-productos-listar"></a>

### Productos: listar catálogo

Devuelve únicamente productos y variantes habilitados del catálogo. Requiere `X-API-Key`.

```bash
curl -X GET "https://empresa.pampaservers.com/api/products?q=harina" \
  -H "X-API-Key: TU_API_KEY"
```

Query params:

- `q`: filtro por nombre, código o descripción (opcional).

Respuesta:

```jsonc
{
  "ok": true,
  "count": 2,
  "items": [
    {
      "id": "67a...",
      "code": "PRD-0001",
      "external_id": "00142",
      "name": "Harina 000 25kg",
      "description": "Bolsa x 25kg",
      "ingredients": [],
      "price": 18500.0,
      "is_available": true,
      "is_featured": false,
      "photo_url": "/static/uploads/products/abc_harina.jpg"
    }
  ]
}
```


<a id="sec-productos-api-list"></a>

### Productos: API list (normales + variantes, con stock)

Listado pensado para integraciones: devuelve productos **simples y con variantes**, con precios por lista y stock agregado/por variante. Los deshabilitados nunca se incluyen. Requiere `X-API-Key`.

```bash
curl -X GET "https://empresa.pampaservers.com/api/products/api-list?q=remera&skip=0&limit=50" \
  -H "X-API-Key: TU_API_KEY"
```

```bash
curl -X GET "https://empresa.pampaservers.com/api/products/api-list?with_variants=1&rubro_id={RUBRO_ID}" \
  -H "X-API-Key: TU_API_KEY"
```

| Parámetro | Tipo | Default | Descripción |
| --- | --- | --- | --- |
| `q` | string | — | Filtro por nombre, código, ID externo o descripción. |
| `rubro_id` | ObjectId | — | Filtra por catálogo (rubro). |
| `with_variants` | string | todos | `1` = sólo con variantes · `0` = sólo simples. |
| `skip` / `limit` | integer | `0` / `100` | Paginación (limit máx. 200). |

Respuesta:

```jsonc
{
  "ok": true,
  "total": 124,
  "count": 2,
  "skip": 0,
  "limit": 50,
  "items": [
    {
      "id": "67a...",
      "code": "PRD-0001",
      "name": "Maní tostado 25kg",
      "price": 18500.0,
      "is_available": true,
      "has_variants": false,
      "variants": [],
      "stock_total": 40, "stock_reserved": 5, "stock_available": 35
    },
    {
      "id": "67b...",
      "name": "Remera lisa",
      "has_variants": true,
      "stock_total": 60, "stock_reserved": 8, "stock_available": 52,
      "variants": [
        {
          "id": "v1", "sku": "REM-L-NEG",
          "size_name": "L", "color_name": "Negro",
          "prices": [ { "list_id": "l1", "list_name": "Mayorista", "price": 5200 } ],
          "stock": 20, "reserved": 3, "available": 17
        }
      ]
    }
  ]
}
```

Notas:

- `has_variants` distingue productos simples (usá `price`) de productos con variantes (usá `variants[].prices[]`).
- El stock viene agregado a nivel producto (`stock_*`) y por variante (`variants[].stock/reserved/available`).
- Los productos con `is_available=false` y las variantes con `is_active=false` se excluyen siempre.
- Para crear un pedido con una variante, usá el `id` de la variante como `variant_id` (ver Pedidos: Crear).


<a id="sec-productos-buscar-agente"></a>

### Productos: Buscar por texto (para agente)

Busca productos en el catálogo por nombre, código interno, ID externo (SKU/categoría), descripción o ingredientes. Soporta **dos modos**: búsqueda simple (GET) y búsqueda múltiple (POST) para resolver varios productos en un solo request. Devuelve **todos los campos** del producto. Requiere `X-API-Key`.

¿Cuándo usar GET vs POST?

- **GET** `?q=harina` — para buscar un solo producto. Retrocompatible.
- **POST** `{"searches": [...]}` — para buscar varios productos de una vez. Hasta 100 búsquedas por request.
- Usa `/api/products` solo si necesitás el listado completo.

GETBúsqueda simple (1 producto)

```bash
curl -X GET "https://empresa.pampaservers.com/api/products/search-agent?q=harina&limit=10" \
  -H "X-API-Key: TU_API_KEY"
```

| Parámetro | Tipo | Default | Descripción |
| --- | --- | --- | --- |
| `q` | string | — | Texto de búsqueda. |
| `featured_only` | string | `0` | `1\|0` — Filtrar solo destacados. |
| `limit` | integer | `20` | Máx. resultados (1–50). |

POSTBúsqueda múltiple (varios productos)

```bash
curl -X POST "https://empresa.pampaservers.com/api/products/search-agent" \
  -H "X-API-Key: TU_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "searches": ["Maní tostado", "Harina 000", "Aceite girasol"],
    "limit": 5
  }'
```

Respuesta POST:

```jsonc
{
  "ok": true,
  "total_searches": 3,
  "limit": 5,
  "results": [
    {
      "query": "Maní tostado",
      "count": 2,
      "items": [
        {
          "id": "67a001...",
          "code": "PRD-0010",
          "external_id": "SKU-MANI-500",
          "name": "Maní Tostado 500g",
          "price": 4500.0,
          "is_available": true,
          "is_featured": true
        }
      ]
    }
  ]
}
```

Notas:

- Los resultados se ordenan primero por destacados (`is_featured`) y luego alfabéticamente.
- **GET**: ideal para una sola búsqueda rápida. Retrocompatible.
- **POST**: hasta 100 productos en `searches`, cada uno con hasta 50 coincidencias (configurable con `limit`).
- Cada entrada en `results` incluye `query` con el término original.
- Si un término no tiene coincidencias: `"count": 0`, `"items": []`.
- Las búsquedas siempre excluyen productos y variantes deshabilitados.


<a id="sec-preventistas-check"></a>

### Preventistas: chequear por teléfono / @lid

Devuelve si un contacto es preventista. Acepta número normal (con `+`/`@c.us`) o un lead temporal (`@lid`). Si llega `@lid` intenta resolverlo vía WAHA para matchear al preventista cargado por teléfono.

```bash
curl -X GET "https://empresa.pampaservers.com/api/preventistas/check?phone=68260267573249@lid" \
  -H "X-API-Key: TU_API_KEY"
```

Respuesta (ejemplo):

```jsonc
{
  "ok": true,
  "is_preventista": true,
  "is_active": true,
  "match": "phone",
  "source": "waha",
  "phone_digits": "5492604000000",
  "phone_base": "2604000000",
  "lead_chat_id": "68260267573249@lid",
  "preventista": {
    "id": "6790ab...",
    "name": "Juan Pérez",
    "alias": "JP",
    "phone_digits": "5492604000000",
    "phone_base": "2604000000",
    "lead_chat_id": "68260267573249@lid",
    "is_active": true
  }
}
```


<a id="modulo-7"></a>

## Pedidos (API)

<a id="sec-pedidos-crear"></a>

### Pedidos: Crear (todas las opciones del módulo)

Crea un pedido con la **misma lógica** que el módulo de creación del panel (Ctrl+Shift+K): cliente existente o nuevo, items con variantes y precio override, descuentos por ítem o total, transporte, retira en local, pasar por alto el mínimo, asignación a preventista y aplicación de saldo a favor. Requiere `X-API-Key`.

Los campos van en el **cuerpo raíz** del JSON (no dentro de `payload`, a diferencia de `POST /api/tickets`).

| Campo | Tipo | Req. | Descripción |
| --- | --- | --- | --- |
| `cliente_mode` | string |  | `existing` (default) o `new`. |
| `cliente_id` | ObjectId | \* | Requerido si `cliente_mode=existing`. |
| `new_razon_social` | string | \* | Requerido si `cliente_mode=new`. Otros: `new_cuit`, `new_dni`, `new_external_id`, `new_telefono`, `new_email`, `new_localidad`, `new_direccion`, `new_provincia`, `new_condicion_iva`. |
| `items` | array | Sí | Cada item: `{ producto, cantidad, product_id?, variant_id?, unit_price? }`. `product_id` resuelve por catálogo; si el producto tiene variantes, `variant_id` es obligatorio y debe estar habilitado; `unit_price` overridea el precio. |
| `discounts` | array |  | Cada uno: `{ id, scope: "item"\|"total", basis: "line"\|"unit", target_item_idx?, units? }`. `id` es el del catálogo de descuentos. |
| `transporte` | object |  | `{ "id": "<transporte_id>" }`. Si se omite, usa el `default_transporte` del cliente. |
| `pickup_in_store` | boolean |  | Retira en local. Default: el del cliente. |
| `skip_minimum` | boolean |  | Pasar por alto el mínimo del grupo. |
| `pedido_contact_type` | string |  | `usuario` (default) o `preventista` (requiere `preventista_id`). |
| `apply_credit` | boolean |  | Aplica el saldo a favor del cliente al pedido (ver "Saldo a favor y cobro"). |
| `force_new_group` | boolean |  | Fuerza un grupo nuevo si hay conflicto de "retira en local" (ver error 409). |
| `comentarios` / `condiciones_venta` | string |  | Notas y condiciones de venta. |

```bash
curl -X POST "https://empresa.pampaservers.com/api/pedidos" \
  -H "X-API-Key: TU_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "cliente_mode": "existing",
    "cliente_id": "67a0c1...",
    "items": [
      { "product_id": "67b0...", "cantidad": 3, "unit_price": 5200 },
      { "product_id": "67b1...", "variant_id": "v1", "cantidad": 2 }
    ],
    "discounts": [
      { "id": "67d0...", "scope": "total" }
    ],
    "transporte": { "id": "672f..." },
    "pickup_in_store": false,
    "skip_minimum": false,
    "pedido_contact_type": "preventista",
    "preventista_id": "6790...",
    "apply_credit": true,
    "condiciones_venta": "30 días"
  }'
```

```bash
curl -X POST "https://empresa.pampaservers.com/api/pedidos" \
  -H "X-API-Key: TU_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "cliente_mode": "new",
    "new_razon_social": "Distribuidora Nueva S.A.",
    "new_cuit": "30-71234567-8",
    "new_telefono": "2604123456",
    "items": [ { "producto": "Maní tostado 25kg", "cantidad": 5 } ]
  }'
```

Respuesta:

```jsonc
{
  "ok": true,
  "ticket": { "id": "ped1...", "type": "pedido", "payload": { "payment_status": "pendiente_pago", "totals": { "total": 18560 } } },
  "credit_applied": 15000,
  "stock_warning": null
}
```

Notas:

- `credit_applied`: monto de saldo a favor imputado (0 si `apply_credit` es false o no había crédito).
- `stock_warning: "no_product_ids"`: el pedido no reservó stock porque los items no traían `product_id` (texto libre).
- `409 group_pickup_mismatch`: el cliente tiene un grupo abierto con el flag opuesto de "retira en local". Reenviá con `force_new_group: true` para crear un grupo nuevo. La respuesta incluye `existing_group`.
- `409 insufficient_stock`: sin stock para uno o más items (incluye `detail`).
- `409 product_unavailable` / `variant_unavailable`: el producto o la variante fueron deshabilitados y el pedido no se crea ni se agrega a un grupo.
- `400 variant_required`: el producto tiene variantes y falta seleccionar una variante habilitada.
- `409 cuit_duplicado` / `external_id_duplicado`: al crear cliente nuevo, ya existe uno con ese CUIT/ID externo (incluye `existing_cliente`).


<a id="sec-pedidos-listar"></a>

### Pedidos: Listar

Lista pedidos con filtros y paginación, ordenados por fecha de creación descendente. Requiere `X-API-Key`.

```bash
curl -X GET "https://empresa.pampaservers.com/api/pedidos?payment_status=pendiente_pago,parcial&cliente_id=67a0c1...&skip=0&limit=50" \
  -H "X-API-Key: TU_API_KEY"
```

| Parámetro | Tipo | Descripción |
| --- | --- | --- |
| `payment_status` | string | `pendiente_pago`, `parcial`, `pagado`, `cancelado`. Acepta lista separada por comas. |
| `status` | string | Estado del ticket (ej: `nuevo pedido`). |
| `cliente_id` | ObjectId | Filtra por cliente. |
| `date_from` / `date_to` | fecha | Rango sobre `created_at` (ISO o `yyyy-mm-dd`). |
| `skip` / `limit` | integer | Paginación (limit máx. 200, default 50). |

Respuesta:

```jsonc
{
  "ok": true,
  "total": 230,
  "count": 50,
  "skip": 0,
  "limit": 50,
  "items": [ { "id": "ped1...", "type": "pedido", "payload": { "payment_status": "pendiente_pago" } } ]
}
```


<a id="sec-pedidos-pendientes"></a>

### Pedidos: Pendientes (atajo)

Atajo que devuelve sólo los pedidos con `payment_status` en `pendiente_pago` o `parcial`. Acepta los mismos filtros de paginación y fecha que el listado. Requiere `X-API-Key`.

```bash
curl -X GET "https://empresa.pampaservers.com/api/pedidos/pendientes?limit=100" \
  -H "X-API-Key: TU_API_KEY"
```

Respuesta:

```jsonc
{ "ok": true, "total": 42, "count": 42, "skip": 0, "limit": 100, "items": [ ... ] }
```


<a id="sec-pedidos-detalle"></a>

### Pedidos: Detalle

Devuelve un pedido por su `id` (ObjectId) o por su `short_id` numérico, con items, descuentos, totales y pagos. Requiere `X-API-Key`.

```bash
curl -X GET "https://empresa.pampaservers.com/api/pedidos/{PEDIDO_ID}" \
  -H "X-API-Key: TU_API_KEY"
```

Respuesta:

```jsonc
{
  "ok": true,
  "pedido": {
    "id": "ped1...",
    "type": "pedido",
    "payload": {
      "payment_status": "parcial",
      "amount_due_ars": 18560,
      "amount_paid_ars": 15000,
      "items": [ ... ],
      "discounts": [ ... ],
      "totals": { "subtotal": 20000, "discount_grand": 1440, "total": 18560 },
      "payments": [ { "method": "saldo_a_favor", "amount_ars": 15000 } ]
    }
  }
}
```

Notas:

- `404 not_found` si no existe un pedido con ese id/short\_id.


<a id="sec-saldo-favor"></a>

### Saldo a favor y cobro (cuenta corriente)

El saldo a favor (crédito) del cliente **no se consume** al crear un pedido pendiente. Sólo se descuenta cuando se aplica explícitamente, ya sea al crear el pedido (`apply_credit`) o al cobrarlo.

saldo: saldo asentado y firmado (<0 a favor, >0 debe). NO incluye facturas de pedidos pendientes.

credito\_a\_favor: crédito disponible (≥ 0). Queda intacto aunque el cliente tenga pedidos pendientes.

pendiente\_cobrar: total de pedidos sin cobrar (factura − pagos parciales).

Leer el crédito desde una integración (con `X-API-Key`): usá la **ficha del cliente**, que ya devuelve `cuenta_corriente` con `saldo`, `credito_a_favor` y `pendiente_cobrar`:

```bash
curl -X GET "https://empresa.pampaservers.com/api/clientes/{CLIENTE_ID}/ficha" \
  -H "X-API-Key: TU_API_KEY"   # ver cuenta_corriente en la respuesta
```

Cobro (panel): los endpoints de cobro usan autenticación de **sesión web** (cookie), no `X-API-Key`. Se documentan acá porque comparten el comportamiento de saldo a favor que sí se puede aplicar por API al **crear** el pedido (`apply_credit`).

Cobrar un pedido aplicando saldo a favor (`apply_credit` + `credit_amount` opcional):

```text
POST https://empresa.pampaservers.com/api/cobranzas/tickets/{PEDIDO_ID}/pay   (sesión web)
{
  "apply_credit": true,
  "credit_amount": 15000,
  "payments": [ { "cuenta_id": "67c0...", "amount": 3560, "currency": "ARS" } ]
}
```

Cobrar un grupo de pedidos (el crédito se aplica FIFO entre los pedidos y el resto con plata real):

```text
POST https://empresa.pampaservers.com/api/cobranzas/grupos/{GRUPO_ID}/pay   (sesión web)
{
  "apply_credit": true,
  "payments": [ { "cuenta_id": "67c0...", "amount": 5000, "currency": "ARS" } ]
}
```

Notas:

- `apply_credit`: si es `true`, se imputa el crédito disponible al pedido/grupo antes de cobrar el resto.
- `credit_amount` (opcional): tope de crédito a aplicar. Si se omite, aplica hasta cubrir el restante. Siempre se capea al crédito disponible y al restante.
- Si el crédito cubre todo, podés cobrar sin enviar `payments` (cobro 100% con saldo a favor).
- La respuesta incluye `credit_applied` con el monto efectivamente imputado.
- Si NO se aplica crédito y se paga todo con plata real, el pedido queda `pagado` y el crédito sigue intacto.
- Por API (`X-API-Key`) podés aplicar crédito al **crear** el pedido con `apply_credit` (ver "Pedidos: Crear").


<a id="modulo-8"></a>

## Grupos (API)

<a id="sec-grupos-listar"></a>

### Grupos: Listar (por cliente, estado, etc.)

Un grupo reúne los pedidos de un mismo cliente (misma modalidad de despacho) que se acumulan hasta alcanzar la compra mínima y se cobran/despachan juntos. Este endpoint lista grupos con filtros y paginación, ordenados del más nuevo al más viejo. Requiere `X-API-Key`.

Estados (`status`): `open` (pendiente/activo), `dispatched` (despachado), `closed` (cerrado), `cancelled` (anulado). Un grupo "pendiente" es el que está en `open`.

```bash
curl -X GET "https://empresa.pampaservers.com/api/grupos?cliente_id=67a0c1...&status=all" \
  -H "X-API-Key: TU_API_KEY"
```

```bash
curl -X GET "https://empresa.pampaservers.com/api/grupos?status=open,dispatched&include_tickets=1&limit=50" \
  -H "X-API-Key: TU_API_KEY"
```

| Parámetro | Tipo | Descripción |
| --- | --- | --- |
| `cliente_id` | ObjectId | Filtra los grupos de un cliente. |
| `status` | string | `open`, `dispatched`, `closed`, `cancelled` o `all` (default: todos). Acepta lista por comas. |
| `dispatch_status` | string | Estado de despacho (ej: `pending_minimum`, `ready`, `processing`, `dispatched`). |
| `include_tickets` | string | `1` para incrustar los pedidos de cada grupo. |
| `skip` / `limit` | integer | Paginación (limit máx. 200, default 50). |

Respuesta:

```jsonc
{
  "ok": true,
  "total": 12,
  "count": 12,
  "skip": 0,
  "limit": 50,
  "items": [
    {
      "id": "grp1...",
      "short_id": 1024,
      "cliente_id": "67a0c1...",
      "status": "open",
      "dispatch_status": "pending_minimum",
      "pickup_in_store": false,
      "minimum_ars": 50000,
      "skip_minimum": false,
      "ticket_ids": ["ped1...", "ped2..."],
      "totals": {
        "total_ars": 38560,
        "paid_ars": 15000,
        "missing_to_minimum_ars": 11440,
        "missing_to_pay_ars": 23560,
        "ticket_count": 2
      }
    }
  ]
}
```

Notas:

- Para "los grupos de un cliente": pasá `cliente_id` (con `status=all` o el estado que quieras).
- Para "los grupos pendientes de un cliente": combiná `cliente_id` con `status=open` (o usá el atajo de la sección siguiente).
- `missing_to_minimum_ars`: cuánto falta para alcanzar la compra mínima. `missing_to_pay_ars`: cuánto falta cobrar.


<a id="sec-grupos-pendientes"></a>

### Grupos: Pendientes (atajo)

Atajo que devuelve sólo los grupos en `status: open` (pendientes/activos). Si además pasás `cliente_id`, devuelve los grupos pendientes de ese cliente. Requiere `X-API-Key`.

```bash
curl -X GET "https://empresa.pampaservers.com/api/grupos/pendientes?limit=100" \
  -H "X-API-Key: TU_API_KEY"
```

```bash
curl -X GET "https://empresa.pampaservers.com/api/grupos/pendientes?cliente_id=67a0c1..." \
  -H "X-API-Key: TU_API_KEY"
```

Respuesta:

```jsonc
{ "ok": true, "total": 5, "count": 5, "skip": 0, "limit": 100, "items": [ { "status": "open", ... } ] }
```

Notas:

- Acepta también `include_tickets=1` y paginación (`skip`/`limit`).


<a id="sec-grupos-detalle"></a>

### Grupos: Detalle (con pedidos)

Devuelve un grupo por su `id` (ObjectId) o por su `short_id` numérico, con la lista completa de sus pedidos serializados. Requiere `X-API-Key`.

```bash
curl -X GET "https://empresa.pampaservers.com/api/grupos/{GRUPO_ID}" \
  -H "X-API-Key: TU_API_KEY"
```

Respuesta:

```jsonc
{
  "ok": true,
  "grupo": {
    "id": "grp1...",
    "status": "open",
    "minimum_ars": 50000,
    "totals": { "total_ars": 38560, "paid_ars": 15000, "missing_to_minimum_ars": 11440 },
    "tickets": [ { "id": "ped1...", "type": "pedido", "payload": { "payment_status": "parcial" } } ]
  }
}
```

Notas:

- `404 not_found` si no existe un grupo con ese id/short\_id.


<a id="sec-grupos-pdf"></a>

### Grupos: Resumen (PDF en base64)

Genera en el servidor un PDF con el resumen completo del grupo y lo devuelve **en base64**. El grupo se presenta como **un único pedido**: los artículos de todos los pedidos se consolidan en una sola lista uniforme (mismo producto+variante suma cantidades), con precio unitario y subtotal por línea. Incluye estado del grupo, estado de pago, totales (total / pagado / saldo pendiente), mínimo de compra si falta, y la lista de pagos registrados. Acepta `id` (ObjectId) o `short_id`. Requiere `X-API-Key` o sesión.

```bash
curl -X GET "https://empresa.pampaservers.com/api/grupos/{GRUPO_ID}/pdf" \
  -H "X-API-Key: TU_API_KEY"
```

Respuesta:

```jsonc
{
  "ok": true,
  "filename": "grupo-G1024-2026-07-09.pdf",
  "content_type": "application/pdf",
  "size_bytes": 4551,
  "grupo": {
    "id": "grp1...",
    "short_id": 1024,
    "status": "open",
    "dispatch_status": "pending_payment"
  },
  "pdf_base64": "JVBERi0xLjMKJf..."
}
```

Notas:

- El PDF NO desglosa por pedido: es una lista única de artículos, como si el grupo fuera un solo pedido completo. Los pagos de todos los pedidos del grupo se listan juntos en orden cronológico (incluye aplicaciones de saldo a favor).
- Para el detalle desglosado por pedido usar `GET /api/grupos/:id` (JSON).
- Para adjuntarlo: decodificar `pdf_base64` a binario con el `filename` sugerido.
- `404 not_found` si no existe un grupo con ese id/short\_id.


<a id="sec-config-compra-minima"></a>

### Config: Compra mínima por cliente

Devuelve la compra mínima configurada en **Perfil → Configs → Compra mínima por cliente**. Es el monto que debe alcanzar la suma de los pedidos de un grupo para pasar a despacho (aunque ya esté pago). `0` = sin mínimo. Requiere `X-API-Key`.

```bash
curl -X GET "https://empresa.pampaservers.com/api/configs/compra-minima" \
  -H "X-API-Key: TU_API_KEY"
```

Respuesta:

```jsonc
{ "ok": true, "minimum_purchase_ars": 50000, "currency": "ARS" }
```

Notas:

- El mínimo es global (aplica a cada grupo de cliente). Cada grupo trae además su propio `minimum_ars` y `missing_to_minimum_ars`.
- Un grupo puede ignorar el mínimo si se creó con `skip_minimum: true`.


<a id="modulo-9"></a>

## Empresa

<a id="sec-company-info"></a>

### Empresa: Información completa

Ficha completa de la empresa para integraciones (agente IA, n8n, etc.). Devuelve en un solo llamado: datos generales de la empresa, cuentas bancarias a las que se puede transferir, monto mínimo de compra, políticas por categoría y la agenda de vivos con el link de la red social. Todos los datos se configuran en **Perfil → Configs**. Requiere `X-API-Key` o sesión web.

**Disponibilidad de cuentas:** cada cuenta de tesorería puede deshabilitarse por separado para WhatsApp (este endpoint) y/o para cobros del panel (pedidos/bolsas), desde **Finanzas → Cuentas → Editar → Disponibilidad**. Por default, `bank_accounts` lista **únicamente las cuentas habilitadas para WhatsApp**; la deshabilitación de cobros del panel no afecta a este endpoint.

```bash
curl -X GET "https://empresa.pampaservers.com/api/company-info" \
  -H "X-API-Key: TU_API_KEY"
```

Query params (filtran `bank_accounts`)

| Parámetro | Valores | Efecto |
| --- | --- | --- |
| `include_disabled` | `1` / `true` | Incluye también las cuentas **deshabilitadas para WhatsApp**. Cada ítem trae el campo `whatsapp_enabled` (`true`/`false`) para distinguirlas. Sin este flag, las deshabilitadas no aparecen. |
| `only_alias` | `1` / `true` | Devuelve **solo las cuentas que tienen alias cargado**. Útil cuando la IA quiere ofrecer únicamente alias (más fáciles de dictar por chat que un CBU). |

Combinaciones posibles

| Llamada | Qué devuelve en `bank_accounts` |
| --- | --- |
| `/api/company-info` | Solo cuentas **habilitadas para WhatsApp**, con y sin alias (comportamiento default). |
| `?only_alias=1` | Solo habilitadas para WhatsApp **que además tienen alias**. |
| `?include_disabled=1` | Todas (habilitadas + deshabilitadas para WhatsApp), con y sin alias. Mirá `whatsapp_enabled` en cada ítem. |
| `?only_alias=1&include_disabled=1` | Solo cuentas con alias, **incluyendo las deshabilitadas** para WhatsApp. |

```text
# Solo cuentas con alias (habilitadas para WhatsApp)
curl -X GET "https://empresa.pampaservers.com/api/company-info?only_alias=1" \
  -H "X-API-Key: TU_API_KEY"

# Con alias, incluyendo las deshabilitadas para WhatsApp
curl -X GET "https://empresa.pampaservers.com/api/company-info?only_alias=1&include_disabled=1" \
  -H "X-API-Key: TU_API_KEY"
```

Respuesta:

```jsonc
{
  "ok": true,
  "company": {
    "trade_name": "PampaTrade",
    "legal_name": "PampaTrade S.A.",
    "cuit": "30-71234567-8",
    "address": "Av. San Martín 450",
    "localidad": "San Rafael",
    "provincia": "Mendoza",
    "phone": "+54 260 4123456",
    "email": "contacto@pampatrade.com",
    "logo_url": "https://..."
  },
  "bank_accounts": [
    {
      "name": "Banco Nación",
      "type": "bank",
      "entity_name": "Banco de la Nación Argentina",
      "holder_name": "PampaTrade S.A.",
      "holder_tax_id_type": "CUIT",
      "holder_tax_id": "30-71234567-8",
      "cbu": "0110012345678901234567",
      "alias": "pampa.trade.nacion",
      "account_number": "12345678-9",
      "currencies": ["ARS"],
      "whatsapp_enabled": true
    }
  ],
  "bank_accounts_filters": { "include_disabled": false, "only_alias": false },
  "minimum_purchase": { "amount": 50000, "currency": "ARS" },
  "policies": [
    { "category": "Ropa", "text": "Los cambios se aceptan dentro de los 15 días..." },
    { "category": "Facturación", "text": "Se emite factura A o B según condición de IVA..." }
  ],
  "live": {
    "enabled": true,
    "active": false,
    "tiktok_url": "https://www.tiktok.com/@pampatrade/live",
    "current_slot": null,
    "schedule": {
      "monday": { "enabled": true, "slots": [ { "label": "Vivo mañana", "start": "10:00", "end": "12:00" } ] },
      "tuesday": { "enabled": false, "slots": [] },
      "...": "resto de los días de la semana"
    }
  }
}
```

Notas:

- `bank_accounts` lista solo cuentas activas con datos de transferencia cargados (CBU, alias o número de cuenta). Excluye cuentas de efectivo y **nunca** incluye saldos: la respuesta es segura para compartir con clientes.
- Por default solo aparecen cuentas **habilitadas para WhatsApp**. Una cuenta deshabilitada solo para cobros del panel (pedidos/bolsas) **sí** aparece acá: ambas disponibilidades son independientes.
- `whatsapp_enabled` indica si la cuenta está habilitada para WhatsApp. Solo puede venir en `false` cuando se pasa `include_disabled=1`; si la IA la muestra, debería aclarar que está deshabilitada.
- `bank_accounts_filters` es un eco de los flags aplicados en la llamada, útil para depurar el flujo en n8n.
- `currencies` indica las monedas que opera cada cuenta (ej: `["ARS"]`, `["USD","USDT"]`).
- `minimum_purchase` es el mismo valor que `GET /api/configs/compra-minima`. `0` = sin mínimo.
- `policies` son las políticas de la empresa por categoría (ropa, facturación, envíos, etc.), texto libre por categoría.
- `live.active` indica si hay un vivo en curso **ahora** (calculado con la timezone del sistema); `live.current_slot` trae el slot en curso (`{ day, label, start, end }`) o `null`. `live.schedule` es la agenda semanal completa (lunes a domingo).


<a id="sec-live-status"></a>

### Live: Estado actual del vivo

Devuelve si hay un vivo activo **en este momento** (calculado server-side con la timezone del sistema, no depende del reloj del visitante), el slot en curso, la URL de TikTok y la agenda semanal. Requiere `X-API-Key` o sesión web.

```bash
curl -X GET "https://empresa.pampaservers.com/api/live" \
  -H "X-API-Key: TU_API_KEY"
```

Respuesta:

```jsonc
{
  "ok": true,
  "live": {
    "enabled": true,
    "tiktok_url": "https://www.tiktok.com/@pampatrade/live",
    "active": true,
    "current_slot": { "label": "Vivo mañana", "start": "10:00", "end": "12:00", "day": "friday" },
    "ended_manually": false,
    "next_check_seconds": 60
  },
  "schedule": {
    "monday": { "enabled": true, "slots": [ { "label": "Vivo mañana", "start": "10:00", "end": "12:00" } ] },
    "...": "resto de los días de la semana"
  }
}
```

Notas:

- `active: false` con `ended_manually: true` significa que el slot en curso se terminó antes de hora vía `POST /api/live/end`.
- `next_check_seconds` sugiere cada cuánto volver a consultar (el catálogo hace poll cada 60s).
- Si `enabled: false` los vivos están deshabilitados globalmente en **Perfil → Configs**.


<a id="sec-live-end"></a>

### Live: Terminar vivo activo

Termina el vivo activo **antes de hora**. Marca el slot en curso como finalizado por hoy (el catálogo saca el cartel de "en vivo" en el próximo poll, ≤60s). No modifica la agenda: la semana siguiente el mismo horario rige normal, y si hoy hay otro vivo agendado más tarde, arranca igual. Requiere `X-API-Key` o sesión web.

```bash
curl -X POST "https://empresa.pampaservers.com/api/live/end" \
  -H "X-API-Key: TU_API_KEY"
```

Respuesta:

```jsonc
{ "ok": true, "ended": true, "slot": { "label": "Vivo mañana", "start": "10:00", "end": "12:00", "day": "friday" } }
```

Notas:

- `409 no_active_live` si no hay ningún vivo activo en este momento.


<a id="modulo-10"></a>

## Tickets

<a id="sec-ticket-pedido"></a>

### Crear ticket: Pedido

Campos del payload (todos van dentro de `"payload":{...}`)

Datos del pedido

| Campo | Tipo | Req. | Descripción |
| --- | --- | --- | --- |
| `name` | string | \* | Nombre del cliente. Obligatorio salvo que se envíe `cliente_id`, `cliente_cuit` o `cliente_phone`. |
| `items` | array | \* | Lista de productos: `{"producto":"Nombre","cantidad":2}`. |
| `comentarios` | string |  | Notas internas o indicaciones. |
| `condiciones_venta` | string |  | Ej: "Contado", "30 días", "Transferencia". |

Asociar cliente existente (opcional, se busca en este orden)

| Campo | Tipo | Descripción |
| --- | --- | --- |
| `cliente_id` | string | ID (ObjectId) del cliente. Prioridad 1. |
| `cliente_cuit` | string | CUIT del cliente, con o sin guiones. Prioridad 2. |
| `cliente_phone` | string | Teléfono del cliente en cualquier formato. Prioridad 3. |

Vendedor / Origen

| Campo | Tipo | Descripción |
| --- | --- | --- |
| `pedido_contact_type` | string | `"preventista"` o `"cliente"`. |
| `preventista_id` | string | ID (ObjectId) del preventista. |
| `preventista` | string | Teléfono del preventista en cualquier formato. |
| `telefono` | string | Teléfono de contacto (si `pedido_contact_type="cliente"`). |
| `country_prefix` | string | Prefijo país (ej: `"549"`). |

Caso 1: Preventista + cliente en DB (por CUIT)

```bash
curl -X POST "https://empresa.pampaservers.com/api/tickets" \
  -H "Content-Type: application/json" \
  -H "X-API-Key: TU_API_KEY" \
  -d '{
    "type":"pedido",
    "payload":{
      "pedido_contact_type": "preventista",
      "preventista": "+5492604000000@c.us",
      "cliente_cuit": "20-12345678-9",
      "items":[
        {"producto":"Harina 000 25kg","cantidad":2},
        {"producto":"Azucar 1kg","cantidad":10}
      ],
      "comentarios":"Entregar martes por la mañana",
      "condiciones_venta":"Contado"
    }
  }'
```

Caso 2: Preventista + cliente no registrado (cliente pendiente)

```bash
curl -X POST "https://empresa.pampaservers.com/api/tickets" \
  -H "Content-Type: application/json" \
  -H "X-API-Key: TU_API_KEY" \
  -d '{
    "type":"pedido",
    "payload":{
      "pedido_contact_type": "preventista",
      "preventista_id": "64a1b2c3d4e5f6789abcd123",
      "name": "Distribuidora Norte S.A.",
      "razon_social": "Distribuidora Norte S.A.",
      "cuit": "30-71234567-8",
      "condicion_iva": "Responsable Inscripto",
      "telefono": "2604123456",
      "email": "ventas@distnorte.com",
      "localidad": "San Rafael",
      "provincia": "Mendoza",
      "direccion": "Av. San Martín 450",
      "items":[
        {"producto":"Harina 000 25kg","cantidad":10}
      ],
      "comentarios":"Cliente nuevo, pide factura A",
      "condiciones_venta":"Contado"
    }
  }'
```

Caso 3: Tipo cliente + cliente en DB

```bash
curl -X POST "https://empresa.pampaservers.com/api/tickets" \
  -H "Content-Type: application/json" \
  -H "X-API-Key: TU_API_KEY" \
  -d '{
    "type":"pedido",
    "payload":{
      "pedido_contact_type": "cliente",
      "cliente_cuit": "20-12345678-9",
      "items":[
        {"producto":"Harina 000 25kg","cantidad":5}
      ],
      "comentarios":"Dejar en depósito trasero",
      "condiciones_venta":"30 días"
    }
  }'
```

Caso 4: Tipo cliente + cliente no registrado

```bash
curl -X POST "https://empresa.pampaservers.com/api/tickets" \
  -H "Content-Type: application/json" \
  -H "X-API-Key: TU_API_KEY" \
  -d '{
    "type":"pedido",
    "payload":{
      "pedido_contact_type": "cliente",
      "name": "Distribuidora Norte S.A.",
      "razon_social": "Distribuidora Norte S.A.",
      "cuit": "30-71234567-8",
      "condicion_iva": "Responsable Inscripto",
      "telefono": "2604555111",
      "email": "ventas@distnorte.com",
      "items":[
        {"producto":"Harina 000 25kg","cantidad":10}
      ],
      "comentarios":"Cliente nuevo, pide factura A",
      "condiciones_venta":"Contado"
    }
  }'
```

Estados: Nuevo → En Proceso → Completado/Enviado


<a id="sec-ticket-reclamo"></a>

### Crear ticket: Reclamo (producto)

Los reclamos tienen **dos modalidades**:

Modalidades de reclamo

`reclamo_mode: "random"` (default)

Reclamo de un consumidor final o persona que compró el producto en otro comercio. Se requieren datos personales completos.

`reclamo_mode: "cliente"`

Reclamo de un cliente registrado. Se asocia al cliente por ID, CUIT o teléfono.

Ejemplo 1: Reclamo random (consumidor final)

```bash
curl -X POST "https://empresa.pampaservers.com/api/tickets" \
  -H "Content-Type: application/json" \
  -H "X-API-Key: TU_API_KEY" \
  -d '{
    "type": "reclamo",
    "payload": {
      "reclamo_mode": "random",
      "motivo": "Producto en mal estado",
      "fecha_envasado": "2026-01-15",
      "lote": "L-12345",
      "local_comercial": "Supermercado X (Sucursal Centro)",
      "name": "Juan Pérez",
      "telefono": "2604123456",
      "country_prefix": "549",
      "direccion": "Calle 123",
      "cp": "5500",
      "email": "juan@correo.com",
      "descripcion": "Bolsa inflada y con olor raro",
      "comentarios": "Adjunta fotos por email"
    }
  }'
```

Ejemplo 2: Reclamo de cliente existente (por CUIT)

```bash
curl -X POST "https://empresa.pampaservers.com/api/tickets" \
  -H "Content-Type: application/json" \
  -H "X-API-Key: TU_API_KEY" \
  -d '{
    "type": "reclamo",
    "payload": {
      "reclamo_mode": "cliente",
      "cliente_cuit": "20-12345678-9",
      "motivo": "Producto vencido en góndola",
      "fecha_envasado": "2025-12-01",
      "lote": "L-99876",
      "local_comercial": "Distribuidora propia",
      "descripcion": "El cliente reporta que recibió mercadería con fecha vencida"
    }
  }'
```

Estados: Recibido → En Análisis → Resuelto/Rechazado


<a id="sec-ticket-reclamo-general"></a>

### Crear ticket: Reclamo general

Los reclamos generales son reclamos **no relacionados a un producto específico**. Pueden ser quejas sobre atención, problemas con pedidos, entregas, facturación, etc.

Modalidades de reclamo general

`reclamo_mode: "random"` (default)

Consumidor final o persona no registrada. Se debe enviar `nombre` y opcionalmente `telefono`, `email`.

`reclamo_mode: "cliente"`

Cliente registrado. Se asocia por `cuit` o `client_id`. Los datos se completan automáticamente.

Ejemplo 1: Reclamo general random (consumidor)

```bash
curl -X POST "https://empresa.pampaservers.com/api/tickets" \
  -H "Content-Type: application/json" \
  -H "X-API-Key: TU_API_KEY" \
  -d '{
    "type": "reclamo_general",
    "payload": {
      "reclamo_mode": "random",
      "nombre": "María López",
      "telefono": "2604320023",
      "email": "maria@ejemplo.com",
      "motivo": "Pedido incompleto, faltaron 3 productos",
      "categoria": "pedido",
      "descripcion": "El pedido #1234 llegó sin los 3 productos lácteos solicitados",
      "comentarios": "El cliente solicita envío urgente"
    }
  }'
```

Ejemplo 2: Reclamo general de cliente existente

```bash
curl -X POST "https://empresa.pampaservers.com/api/tickets" \
  -H "Content-Type: application/json" \
  -H "X-API-Key: TU_API_KEY" \
  -d '{
    "type": "reclamo_general",
    "payload": {
      "reclamo_mode": "cliente",
      "cuit": "20-12345678-9",
      "motivo": "Mala atención del preventista",
      "categoria": "preventista",
      "descripcion": "El preventista no visitó el local en las últimas 3 semanas"
    }
  }'
```

Estados: Recibido → En Análisis → Resuelto/Rechazado


<a id="sec-ticket-prospecto"></a>

### Crear ticket: Prospecto / Lead

Un prospecto es un **futuro cliente**. Tiene los mismos campos que un cliente (CUIT, razón social, dirección, etc.) más un campo `resumen` que indica qué busca.

Campos del prospecto

`resumen` **\*** — Qué busca

`resumen_detalle` — Detalle libre

`name` **\*** — Razón social o nombre

`telefono` **\*** — Teléfono (se normaliza)

`cuit` — CUIT

`condicion_iva` — Condición IVA

`email` — Correo electrónico

`country_prefix` — Prefijo país (default `549`)

`direccion` — Dirección

`localidad` — Localidad / Ciudad

`provincia` — Provincia / Estado

`tipo_negocio` — Tipo de negocio

`notas` — Notas internas

**\*** Campos obligatorios: `name`, `telefono`, `resumen`.

```bash
curl -X POST "https://empresa.pampaservers.com/api/tickets" \
  -H "Content-Type: application/json" \
  -H "X-API-Key: TU_API_KEY" \
  -d '{
    "type":"prospecto",
    "payload":{
      "resumen":"ser_mayorista",
      "resumen_detalle":"Quiere abrir cuenta mayorista para su cadena",
      "name":"Supermercado Gómez S.R.L.",
      "cuit":"20-30456789-1",
      "condicion_iva":"Responsable Inscripto",
      "email":"maria@gomez-super.com",
      "telefono":"2604556677",
      "country_prefix":"549",
      "direccion":"Av. San Martín 1234",
      "localidad":"San Rafael",
      "provincia":"Mendoza",
      "tipo_negocio":"supermercado",
      "notas":"Contactar lunes a viernes 9-17hs"
    }
  }'
```

Estados: Nuevo → Contactado → Cliente/Descartado

Valores de `resumen`:

- `ser_cliente` — Quiere ser cliente
- `ser_mayorista` — Quiere ser mayorista
- `lista_productos` — Pide lista de productos / precios
- `consulta_compra` — Consulta para comprar
- `distribucion` — Quiere distribuir productos
- `otro` — Otro interés


<a id="sec-ticket-consulta"></a>

### Crear ticket: Consulta general

```bash
curl -X POST "https://empresa.pampaservers.com/api/tickets" \
  -H "Content-Type: application/json" \
  -H "X-API-Key: TU_API_KEY" \
  -d '{
    "type":"consulta",
    "payload":{
      "name":"Carlos",
      "consulta":"¿Tienen lista de precios actualizada?",
      "email":"carlos@empresa.com",
      "telefono":"5492604000000"
    }
  }'
```

Estados: Nuevo → En seguimiento → Resuelto


<a id="modulo-11"></a>

## Exclusiones

<a id="sec-exc1"></a>

### Crear Exclusión (opción 1 vía /api/tickets)

```bash
curl -X POST "https://empresa.pampaservers.com/api/tickets" \
  -H "Content-Type: application/json" \
  -H "X-API-Key: TU_API_KEY" \
  -d '{
    "type":"exclusion",
    "payload":{
      "phone":"2604320023",
      "country_prefix":"549"
    }
  }'
```


<a id="sec-exc2"></a>

### Crear Exclusión (opción 2 alias /api/exclusions)

```bash
curl -X POST "https://empresa.pampaservers.com/api/exclusions" \
  -H "Content-Type: application/json" \
  -H "X-API-Key: TU_API_KEY" \
  -d '{
    "payload":{
      "phone":"2604320023",
      "country_prefix":"549"
    }
  }'
```

También podés enviar el teléfono ya concatenado (con + o @c.us). La API lo normaliza automáticamente:

```bash
curl -X POST "https://empresa.pampaservers.com/api/exclusions" \
  -H "Content-Type: application/json" \
  -H "X-API-Key: TU_API_KEY" \
  -d '{
    "payload":{
      "phone":"+5492604320023@c.us"
    }
  }'
```


<a id="sec-exc-check"></a>

### Chequear Exclusión

```bash
curl -X GET "https://empresa.pampaservers.com/api/exclusions/check?phone=5492604320023" \
  -H "X-API-Key: TU_API_KEY"
```

```bash
curl -X GET "https://empresa.pampaservers.com/api/exclusions/check?phone=+5492604320023@c.us" \
  -H "X-API-Key: TU_API_KEY"
```


<a id="sec-agent"></a>

### Estado agente (manual/automático)

Devuelve `status: "manual"` (la IA no debe responder) o `status: "automatico"`. Motivos de `manual`:

La cancelación de mensajes del agente en la cola se configura en **Perfil → Configuración de mensajes → Cancelación automática**: inmediata, con un tiempo de gracia en segundos o desactivada si la validación se hace en n8n. Esta opción no cambia el estado devuelto por esta API.

- `reason: "exclusion"` — el teléfono tiene una exclusión registrada.
- `reason: "open_ticket"` — el teléfono tiene un ticket abierto de un tipo que requiere una persona: `prospecto`, `prospecto_pedido`, `consulta`, `reclamo` o `reclamo_general` (incluye `ticket_type`, `ticket_status` y `ticket_id`). Al cerrarse el ticket el chat vuelve a `automatico`.
- `reason: "manual_override"` — un operador activó el modo manual desde el chat embebido del sistema (incluye `set_at` y `set_by_name`).

Los **pedidos** y las **bolsas** abiertas no ponen el chat en manual por sí solos: ahí el agente sigue respondiendo consultas (estado del pedido, etc.) salvo modo manual explícito o exclusión.

```bash
curl -X GET "https://empresa.pampaservers.com/api/agent/status?phone=5492604320023" \
  -H "X-API-Key: TU_API_KEY"
```

```bash
curl -X GET "https://empresa.pampaservers.com/api/agent/status?phone=+5492604320023@c.us" \
  -H "X-API-Key: TU_API_KEY"
```


<a id="modulo-12"></a>

## Email WebHook

<a id="sec-email-webhook-flujo"></a>

### Email WebHook: Flujo completo

Cuando se crea un **pedido** (desde formulario, catálogo o API), el sistema:

1. **Resuelve productos**: cada nombre se matchea case-insensitive con la DB para obtener `product_id`, `product_code` y `external_id`.
2. **Crea el ticket** de tipo `pedido` con todos los datos del cliente y productos.
3. **Genera un batch\_id** (UUID v4) que identifica al grupo de emails de este pedido.
4. **Crea documentos en outbox\_messages** con `channel: "email"`:
   - `email_target: "client"` → email del cliente (si tiene)
   - `email_target: "business"` → email de la empresa (solo si está configurado en Perfil → Business Email)
   - `email_target: "sales_rep"` → email del preventista (solo si el pedido fue cargado por un preventista con email)
5. **Envía un POST al Email WebHook** con todos los datos del pedido y una `callback_url`.
6. El webhook externo procesa los emails y **responde al callback\_url** con el status de cada envío.
7. El sistema actualiza el status de cada documento en outbox y **notifica al Monitor de mensajes** en tiempo real via SSE.

Los emails aparecen en el **Monitor de mensajes** (Perfil → Monitor, tipo "Email") con icono de email y la dirección de destino en lugar del teléfono.


<a id="sec-email-webhook-payload"></a>

### Email WebHook: Payload enviado al webhook

El sistema envía un `POST` al **Email WebHook URL** con el siguiente body JSON:

```jsonc
{
  "order_id": "665fa1b2c3d4e5f678901234",
  "batch_id": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "client_name": "Distribuidora Sur SRL",
  "client_company": "Distribuidora Sur SRL",
  "client_cuit": "30712345678",
  "client_email": "contacto@distribuidorasur.com",
  "client_external_id": "CLI-0042",
  "business_email": "ventas@miempresa.com",
  "items": [
    {
      "id": "665fa1b2c3d4e5f678900001",
      "external_id": "SKU-MANI-500",
      "detail": "Maní Tostado 500g",
      "quantity": 10
    }
  ],
  "notes": "Entregar antes de las 14hs\nCondiciones de venta: 30 días",
  "sales_rep": "Juan Pérez",
  "sales_rep_email": "juan.perez@miempresa.com",
  "created_at": "2026-03-03T14:30:00-03:00",
  "timezone": "America/Argentina/Buenos_Aires",
  "callback_url": "https://empresa.pampaservers.com/api/email-webhook/callback/a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "email_targets": [
    {"target": "client", "email": "contacto@distribuidorasur.com", "outbox_id": "665fa1b200000001"},
    {"target": "business", "email": "ventas@miempresa.com", "outbox_id": "665fa1b200000002"},
    {"target": "sales_rep", "email": "juan.perez@miempresa.com", "outbox_id": "665fa1b200000003"}
  ]
}
```

| Campo | Tipo | Descripción |
| --- | --- | --- |
| order\_id | string | ID del ticket (pedido) en MongoDB |
| batch\_id | string (UUID) | Identificador único del lote de emails. Se usa en el callback\_url. |
| client\_name | string | Razón social / nombre del cliente |
| client\_company | string | Empresa del cliente (mismo que client\_name) |
| client\_cuit | string | CUIT/DNI del cliente |
| client\_email | string | Email del cliente |
| client\_external\_id | string | Código/ID externo del cliente en sistemas de terceros. |
| business\_email | string\|null | Email de la empresa. `null` si no está configurado. |
| items[] | array | Lista de productos del pedido |
| items[].id | string | ID interno del producto (ObjectId) |
| items[].external\_id | string | Código/SKU externo del producto |
| items[].detail | string | Nombre del producto |
| items[].quantity | integer | Cantidad solicitada |
| notes | string | Notas del pedido. |
| sales\_rep | string\|null | Nombre del preventista (null si no aplica) |
| sales\_rep\_email | string\|null | Email del preventista (null si no aplica) |
| created\_at | string (ISO 8601) | Fecha y hora de creación en la zona horaria configurada |
| timezone | string | Zona horaria del sistema |
| callback\_url | string (URL) | URL para enviar el resultado. Incluye el batch\_id. |
| email\_targets[] | array | Lista de destinatarios (target, email, outbox\_id) |


<a id="sec-email-webhook-callback"></a>

### Email WebHook: Callback (respuesta del webhook)

Cuando el webhook externo termina de enviar los emails, debe responder al `callback_url` con un `POST`:

- **Endpoint:** `POST /api/email-webhook/callback/{batch_id}`
- **Auth:** No requiere API key (el batch\_id UUID actúa como token de verificación)
- **Content-Type:** `application/json`

Cada clave del body es **opcional**; solo se procesan las que existen. Si un email no se envió, simplemente no incluyas esa clave.

```bash
curl -X POST "https://empresa.pampaservers.com/api/email-webhook/callback/a1b2c3d4-e5f6-7890-abcd-ef1234567890" \
  -H "Content-Type: application/json" \
  -d '{
    "email_client": {
      "success": true,
      "error": ""
    },
    "email_business": {
      "success": true,
      "error": ""
    },
    "email_sales_rep": {
      "success": false,
      "error": "Dirección de email inválida"
    }
  }'
```

| Campo | Tipo | Descripción |
| --- | --- | --- |
| email\_client | object (opcional) | Resultado del envío al email del cliente |
| email\_business | object (opcional) | Resultado del envío al email de la empresa |
| email\_sales\_rep | object (opcional) | Resultado del envío al email del preventista |
| \*.success | boolean | `true` si el email se envió correctamente, `false` si falló |
| \*.error | string | Mensaje de error (vacío si success=true) |

**Respuesta del callback:**

```jsonc
// Respuesta exitosa (200):
{
  "ok": true,
  "results": {
    "email_client": {"updated": 1, "status": "success"},
    "email_business": {"updated": 1, "status": "success"},
    "email_sales_rep": {"updated": 1, "status": "error"}
  }
}

// Error - batch no encontrado (404):
{"ok": false, "error": "batch_not_found"}

// Error - JSON inválido (400):
{"ok": false, "error": "invalid_json"}
```

**Escenario completo** (3 emails): cliente + empresa + preventista. El callback recibe status de los 3.

**Sin preventista** (2 emails): cliente + empresa. No incluir `email_sales_rep` en el callback.

**Sin business email**: si no se configuró, no se genera el envío `email_business` ni el registro en outbox.

**Regla general:** solo enviar las claves correspondientes a los `email_targets` que fueron incluidos en el payload original.

**Monitor de mensajes:** solo los emails efectivamente encolados aparecen en Perfil → Monitor con tipo "Email". Los estados se actualizan en tiempo real cuando el callback responde.

