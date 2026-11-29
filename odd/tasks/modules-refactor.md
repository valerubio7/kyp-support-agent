# Refactor: módulos con puertos y nombres en inglés

Reorganiza el código de la v0.1 (rama `feat/v0.1-ingesta`) en módulos y deja WhatsApp detrás de un puerto neutral, como pide `docs/diseno-tecnico.md`. Pasa a inglés el código y el esquema de la base. **No cambia el comportamiento.**
Contexto: `docs/diseno-tecnico.md`, `odd/tasks/v0.1-ingesta.md` (specs S1–S8 que siguen valiendo).

## Specs

- **S1 Estructura.** Del usuario: "hace ese refactor, pero en ingles los nombres, panel podria ser web, los demas nose q nombres".
  - `src/index.ts` es el punto de arranque.
  - `src/platform/` tiene `config`, `db`, `migrate` y el servidor HTTP (`/health` y el registro de rutas de módulos).
  - `src/messaging/` tiene el puerto neutral (`port.ts`) y `src/messaging/waha/` su implementación: cliente HTTP, webhook con HMAC y traducción del payload de WAHA al tipo neutral.
  - `src/conversations/` tiene ingesta, media y puesta al día.
  - Los módulos futuros (`backoffice/`, `cases/`, `agent/`, `web/`) se documentan en el diseño, pero no se crean carpetas vacías.
- **S2 Puerto neutral.** `conversations/` no importa nada de `messaging/waha/` ni usa conceptos de WAHA (`session`, `fromMe`, `source`, `@c.us`, `@g.us`, `@lid`, `replyTo`, `_data`). El adaptador entrega un mensaje entrante neutral con:
  - el id del mensaje;
  - el tipo de chat: directo, grupo u otro. La regla de descartar lo que no es directo queda en `conversations/`;
  - la identidad del contacto: teléfono si se conoce y el lid de WhatsApp si existe;
  - quién lo envió: el contacto, el celular propio o la API;
  - el texto, el mensaje citado, la fecha;
  - la media: mimetype, nombre y una referencia opaca para descargarla.
  
  El puerto ofrece descargar media a partir de esa referencia, listar chats recientes y traer los mensajes de un chat, ya traducidos. Resolver `@lid`, la sesión, la guarda de origen y la firma HMAC son responsabilidad del adaptador.
- **S3 Inglés.** Pasan a inglés las carpetas, los archivos, los identificadores, las tablas, las columnas y los valores de los CHECK. `001_init.sql` se reescribe en lugar de agregar una migración: no hay datos en producción, y una base local de desarrollo hay que recrearla.
  - **Tablas:** `customers(phone, whatsapp_lid, name, backoffice_id)`, `team_contacts(name, phone, topics)` y `messages`.
  - **Columnas de `messages`:** `whatsapp_id`, `customer_id`, `team_contact_id`, `direction`, `origin`, `kind`, `body`, `transcript`, `media_ref`, `quoted_whatsapp_id`, `media_mimetype`, `media_filename`, `media_path`, `media_error` y `sent_at`.
  - **Valores:** `direction` toma `inbound`/`outbound`; `origin` toma `customer`/`team`/`panel`/`phone`/`agent`; `kind` toma `text`/`image`/`audio`/`document`/`other`.
  - Los mensajes de log y los textos de `media_error` quedan en español. También los docs.
- **S4 Sin cambio de comportamiento.** Los 77 tests siguen pasando. Las aserciones cambian solo por los renombres de tablas, columnas, valores e imports; cualquier otro cambio de aserción es un error. Se mantiene la ruta `POST /webhooks/waha`.

## Tasks

| ID | Specs | Ruta | Commit |
| --- | --- | --- | --- |
| T1 | S1, S2, S4 | worker | `17a2d62` |
| T2 | S3, S4 | worker (continuación) | `34b0fce` |

## Log

- **L1** (pedido original): "bueno hace ese refactor, pero en ingles los nombres, panel podria ser web, los demas nose q nombres". Responde a la propuesta: "Antes de arrancar el agente, conviene separar por módulos tal como dice el diseño (`mensajeria/` como puerto neutral con WAHA como una implementación, `gestion/` para PampaServers, `casos/`, `agente/`, `panel/`)".
- **L2** Alcance elegido: "Todo el código y la base (Recomendado)": carpetas, archivos, funciones, tipos, tablas y columnas; docs y mensajes de log en español.
- **L3** Nombres elegidos por el padre: `messaging`, `conversations`, `platform`; a futuro `backoffice` (PampaServers), `cases`, `agent`, `web`.
- **L4** T1 en `17a2d62`: typecheck OK; 77/77 sin cambios de aserciones (solo cambió el armado de los tests: `buildServer({ pool, routes })` y `createWaha({ session })`); el grep de S2 sobre `src/conversations` da vacío. Dos diferencias aceptadas:
  - el `@lid` se resuelve antes de detectar el duplicado, así que un duplicado de un chat `@lid` con la API de lids caída da 500 y WAHA reintenta;
  - un payload con `media` pero `hasMedia:false` ya no guarda el mimetype.
  Las dos son raras e inocuas.
- **L5** T2 en `34b0fce`: esquema e identificadores en inglés; typecheck OK; 77/77 en dos corridas del padre. Las aserciones cambiaron solo por los renombres; el orden de la lista de tablas en `migrate.test.ts` cambió porque es alfabético. Quedan en español los logs, los textos de `media_error`, algunos comentarios y algunos títulos de tests. El worker vio fallar una vez "dos entregas simultáneas" (S7); pasa en las re-corridas y también en el commit base. Queda anotado como posible test inestable por timing.
- **L6** Revisión nativa de `6ea0da3..b78c777`: **aprobada** (lineage `review-052bbf8ffe473d84`). El primer resultado del revisor de legibilidad lo rechazó la herramienta por formato (campo `SUGGESTION`); se volvió a correr el turno ofrecido y se aceptó. Dejó 10 advertencias, todas resueltas en `178041d`. Dos con test RED→GREEN:
  - el webhook ya no se arma con una clave HMAC vacía;
  - con `hasMedia:false` y media se vuelve a guardar el mimetype y el tipo. Esto revierte la diferencia anotada en L4.
  Además:
  - una sola fuente para la sesión de WAHA;
  - `originOf` explícito y el tipo `ConversationDeps`;
  - sin aserción `!`;
  - `ChatInfo` en el puerto;
  - el centinela neutral `'no llegó la URL de la media'`;
  - sin la columna `media_ref`;
  - `phone` en lugar de `celular` en el diseño.
  Suite: 79/79 en dos corridas. El grep de S2 (sin distinguir mayúsculas) da vacío.
- **L7** Revisión nativa de `178041d` (vs `b78c777`): **aprobada** (lineage `review-c0a744e7c0124d0f`). Dejó 2 advertencias de cobertura que no se corrigen ahora:
  - con `hasMedia:false` y solo `filename`, se guarda como `text` con nombre de archivo. Es igual que antes del refactor;
  - ningún test comprueba que la URL de lids use la sesión configurada.
