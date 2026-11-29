# K&P Support Agent — Diseño técnico

Propuesta inicial basada en `PRODUCT.md`. Todo lo marcado **[decidir]** espera confirmación.

## 1. Principio central

**El modelo no tiene herramientas de escritura.** Solo puede consultar (herramientas de lectura) y devolver un plan estructurado. Toda escritura (registrar pagos, despachar, enviar mensajes) la hace un ejecutor determinístico, después de la aprobación, con datos validados por esquema.

Así, "lee con libertad, escribe con aprobación" es una garantía de la arquitectura, no una instrucción en el prompt. También contiene la inyección de prompt: un mensaje malicioso de una clienta puede, como mucho, generar una propuesta rara que una persona ve antes de que pase nada.

## 2. Arquitectura

Monolito modular, un solo despliegue, Postgres como única dependencia de estado (datos + cola de trabajos).

```
WAHA ──webhook──▶ ┌────────────────────────────────────────────┐ ◀── Panel web (SSE)
                  │  Núcleo                                    │
                  │  hilos · casos · planes · ejecutor · reglas│
                  │  cola de trabajos (Postgres)               │
                  └──┬──────────┬──────────┬──────────┬────────┘
                     │          │          │          │
               Mensajería   Gestión    Modelo   Transcripción
               (WAHA)    (PampaServers) (DeepSeek)  [decidir]
```

Cada proveedor vive detrás de un puerto propio; el núcleo nunca importa un SDK de proveedor.

| Puerto | Responsabilidad |
| --- | --- |
| `Mensajeria` (`src/messaging/port.ts`) | Hoy: descargar media por referencia opaca, listar chats recientes y traer los mensajes de un chat, ya traducidos al tipo neutral (`InboundMessage`). Los eventos entrantes los entrega el adaptador (`messaging/waha/`) a `conversations/`. Después: enviar texto y reenviar media. |
| `Gestion` | Lecturas libres (ficha, saldo, pedidos, pagos) y escrituras tipadas (registrar pago, pasar a despacho, datos de envío). Depende de la API de PampaServers **[investigar]**. |
| `Modelo` | Turno de agente con herramientas de lectura y salida estructurada. API compatible con OpenAI, para poder cambiar de proveedor. |
| `Transcripcion` | Audio → texto. |

### Estructura de carpetas

```
src/
  index.ts          punto de arranque: cablea config, base, migraciones, HTTP, adaptador y puesta al día
  platform/         config, db, migrate y servidor HTTP (/health + registro de rutas de módulos)
  messaging/        puerto neutral (port.ts)
    waha/           adaptador: cliente HTTP, webhook con HMAC y traducción del payload de WAHA
  conversations/    ingesta, media y puesta al día; solo importa de messaging/port.ts y platform/
```

`conversations/` no conoce conceptos de WAHA (sesión, `fromMe`, `@lid`, etc.): resolver `@lid`, la sesión, la guarda de origen de la media y la firma HMAC son del adaptador.
Módulos futuros (aún sin carpeta): `backoffice/` (puerto de gestión), `cases/` (casos, planes, ejecutor), `agent/` (modelo y transcripción) y `web/` (panel).

Stack: TypeScript sobre Bun (runtime, instalación de dependencias y tests), Postgres, `pg-boss` para la cola, Fastify o Hono para la API, React + Vite para el panel, Zod para los esquemas compartidos (plan, pasos, payloads).

Despliegue: servidor propio con Dokploy. Un `docker-compose` con `app`, `waha` y `postgres`, con volúmenes persistentes para la sesión de WAHA y para Postgres. WAHA se comunica con la app solo por la red interna; lo único expuesto (con dominio y TLS por Traefik) es el panel.

Como un servidor de casa se puede cortar (luz, internet), al arrancar la app **se pone al día**: le pide a WAHA los mensajes recientes de cada chat y guarda los que falten (es idempotente por `whatsapp_id`). No se confía en que el webhook entregue lo que llegó mientras el servidor estuvo caído.

## 3. Modelo de datos

| Tabla | Campos clave | Notas |
| --- | --- | --- |
| `customers` | `phone` (único), `whatsapp_lid` (único), `backoffice_id`, `name` | Se vincula a la ficha del sistema de gestión (`backoffice_id`); el `whatsapp_lid` es el id interno de WhatsApp si existe. |
| `messages` | `whatsapp_id` (único), `customer_id`, `team_contact_id`, `direction` (`inbound`·`outbound`), `origin` (`customer`·`team`·`panel`·`phone`·`agent`), `kind` (`text`·`image`·`audio`·`document`·`other`), `body`, `transcript`, `media_ref`, `quoted_whatsapp_id`, `sent_at` | El `whatsapp_id` único hace que los reintentos del webhook sean inofensivos. |
| `casos` | `customer_id`, `estado`, `plan_vigente`, `motivo_pendiente` | Índice único parcial: un solo caso no resuelto por clienta. Nunca se borra. |
| `planes` | `caso_id`, `version`, `quiere_ahora`, `disparado_por` | Inmutables: cada replanificación crea una versión nueva. |
| `pasos` | `plan_id`, `orden`, `tipo`, `accion`, `payload`, `condicion`, `estado`, `heredado_de` | Los pasos ya ejecutados se heredan a la versión nueva sin cambios. |
| `ejecuciones` | `paso_id` (único), `estado`, `inicio`, `fin`, `resultado`, `error` | Es el historial (regla 12) y la garantía contra duplicados (regla 8). |
| `aprobaciones` | `plan_id`, `tramo`, `editado`, `diff` | Lo propuesto contra lo aprobado: la métrica que habilita el modo automático. |
| `preguntas` | `caso_id`, `destino` (`panel`·`equipo`·`clienta`), `team_contact_id`, `whatsapp_id`, `opciones`, `respuesta` | La respuesta de una persona del equipo se vincula por `quoted_whatsapp_id` o, si no cita nada, con su pregunta abierta más antigua. |
| `reglas` | `tema`, `texto`, `activa`, `origen_pregunta_id` | Las reglas aprendidas guardan de qué pregunta salieron. |
| `personalidad` | `tono`, `ejemplos` | Una sola fila. |
| `team_contacts` | `name`, `phone` (único), `topics` | A quién se le pregunta qué. Solo personas, sin grupos. Sus chats nunca se tratan como clientas. |

## 4. Estados del caso

| Desde | Evento | Hacia |
| --- | --- | --- |
| — / Resuelto | Mensaje de la clienta | Por revisar (caso nuevo) |
| Por revisar | Aprobar tramo y se ejecuta hasta una espera | Esperando a la clienta / Esperando al equipo |
| Por revisar | Aprobar tramo y se ejecuta todo | Resuelto |
| Por revisar | El agente necesita un dato o una decisión | Necesita respuesta |
| Necesita respuesta | La persona responde | Por revisar |
| Esperando (cualquiera) | Llega la respuesta esperada | Por revisar |
| Esperando (cualquiera) | Vence el plazo de seguimiento | Por revisar (propuesta de seguimiento) |
| Cualquiera menos Resuelto | Un paso falla o "dejar pendiente" | Pendiente (con motivo) |
| Pendiente | Marcar como hecho / volver a revisar | Resuelto / Por revisar |
| Cualquiera menos Resuelto | Mensaje nuevo de la clienta o mensaje desde el celular | Replanificar → Por revisar |

## 5. Flujo de un mensaje entrante

1. **Webhook.** Se valida el secreto de WAHA y se guarda el mensaje (idempotente por `whatsapp_id`). Si es audio o imagen, se encola la transcripción o la lectura.
2. **Clasificación.**
   - Chat de grupo (`@g.us`) → se descarta sin guardarse. El agente no usa grupos.
   - Chat individual de una persona de `team_contacts` → si tiene una pregunta abierta, es la respuesta (por cita o la más antigua). Nunca abre un caso de clienta.
   - Cualquier otro chat individual → se agrega al hilo de esa clienta.
   - Mensaje propio (`fromMe`) que no salió del panel → origen `celular`. Se agrega al hilo y marca el plan como desactualizado. Esto resuelve la pregunta abierta de los mensajes enviados por fuera del panel.
3. **Agrupado (regla 4).** Se programa `replanificar(clienta)` a 90 s **[decidir]**. Cada mensaje nuevo reinicia el temporizador (un solo trabajo por clienta).
4. **Turno del agente.** El contexto incluye el hilo completo (resumido si no entra), el plan vigente con los pasos ejecutados, las reglas activas, la personalidad y la ficha. El agente hace las consultas que quiera y devuelve `{ quiere_ahora, pasos[], preguntas[] }`, que se valida con Zod.
   - Si la salida es inválida, se reintenta una vez. Si vuelve a fallar, el caso pasa a Necesita respuesta y se muestra el error.
   - El validador también aplica reglas fijas: el mensaje a la clienta va último en su tramo, solo se aceptan acciones de una lista blanca y los montos tienen que ser positivos.
5. **Persistencia.** Se crea una nueva versión del plan con los pasos ejecutados heredados y el caso pasa a Por revisar. El panel se entera por SSE.

## 6. Aprobación y ejecución

`POST /casos/:id/aprobar { plan_version, ediciones }`

1. En una transacción se bloquea el caso (`FOR UPDATE`). Si `plan_version` ya no es la vigente, se responde `409` con el aviso "el plan cambió" y no se ejecuta nada (regla 6).
2. Se guarda la `aprobacion` con el diff de las ediciones, se marcan los pasos del tramo como aprobados y se encola `ejecutar(tramo)`.
3. El ejecutor recorre los pasos en orden:
   - Inserta la `ejecucion` (única por paso). Si ya existe y está hecha, la saltea (regla 8).
   - Vuelve a verificar la condición con una lectura (regla 7). Por ejemplo, que no exista ya un pago con ese número de operación.
   - Ejecuta y registra el resultado.
   - Si falla, frena y el caso pasa a Pendiente con el motivo.
4. **Tareas manuales.** Registrar pagos y pasar a despacho no se pueden hacer por API, así que son pasos de tipo `manual`. El ejecutor se frena en ellos y el panel muestra los datos exactos (monto, cuenta, comprobante, bolsa).
   - Cuando la persona marca "Hecho", se verifica con una lectura: el pago aparece en la bolsa (`paid_ars`) o el `dispatch_status` avanzó.
   - Si la verificación no lo encuentra, el panel avisa y la persona decide entre reintentar y confirmar igual. Las dos opciones quedan en el historial.
   - Después se ejecuta el resto del tramo; el mensaje a la clienta sigue yendo último.
   - Cuando PampaServers sume el cobro a la API, el pago pasa a ser un paso automático sin cambiar el resto del plan.
5. **Caída a mitad de un paso.** Al reiniciar, una ejecución que quedó en `ejecutando` no se reintenta a ciegas. Se verifica el efecto con una lectura: si el efecto existe se marca hecha y si no, fallida, con lo que el caso pasa a Pendiente. Esto requiere que cada escritura tenga una lectura que la confirme **[investigar en PampaServers]**.

## 7. Pruebas: los casos de ejemplo como evaluaciones

`evals/casos/*.yaml` define, para cada caso de `PRODUCT.md`:

- el hilo de mensajes;
- el estado simulado del sistema de gestión (un `Gestion` falso en memoria);
- lo esperado: tipos y acciones de los pasos, campos clave de los payloads, el estado final y las prohibiciones (por ejemplo, "no promete día de salida").

El runner usa el modelo real y se corre antes de cambiar el prompt, el modelo o las reglas. El núcleo (estados, ejecutor, idempotencia) tiene tests unitarios comunes, con proveedores falsos.

## 8. Seguridad

- **Sin usuarios no significa sin autenticación.** El panel puede mover plata, así que va detrás de una capa de acceso: una contraseña única con sesión, o Tailscale / Cloudflare Access **[decidir]**.
- El webhook de WAHA se valida con un secreto. Los secretos van en variables de entorno.
- En el prompt, el contenido de las clientas se delimita como datos, nunca como instrucciones. La garantía real es la del punto 1.
- **Datos personales.** Comprobantes y teléfonos se envían al proveedor del modelo (Ley 25.326). Hay que asumirlo explícitamente y mantener el modelo reemplazable.

## 9. Dirección de UX

La pantalla central es una **bandeja de triage**, no un dashboard. El objetivo es vaciarla rápido y sin errores.

- **Orden por lo que me toca:** Necesita respuesta → Por revisar (las más antiguas primero) → esperas vencidas. Las esperas vigentes y lo resuelto van a pestañas secundarias.
- **El caso en una sola vista:** a la izquierda, el hilo con imágenes y transcripciones en línea. A la derecha, "qué quiere ahora", el **tramo actual** con sus datos exactos (monto, cuenta, operación) y el mensaje editable. Los pasos posteriores a la espera se ven atenuados.
- **Flujo de teclado:** aprobar, editar el mensaje, dejar pendiente y pasar al siguiente. Después de aprobar, salta solo al siguiente caso.
- **Plan desactualizado:** se avisa en línea, mostrando qué cambió. Nunca con un modal que se cierra sin leer.
- **Configuración** (voz, reglas, conexiones) es secundaria y no compite con la bandeja en la navegación principal.

El diseño visual detallado se hace después de cerrar este modelo.

## 10. Fases

| Fase | Entrega | Riesgo que despeja |
| --- | --- | --- |
| F0 Investigación | Mapa de la API de PampaServers; prueba de DeepSeek con comprobantes reales; servicio de transcripción elegido. | Si el producto es viable tal como está definido. |
| F1 Sombra | WAHA entra, hilos, el agente propone y el panel muestra. No se ejecuta nada; el equipo sigue respondiendo desde el celular y eso queda registrado como origen `celular`. Evaluaciones corriendo. | Calidad real de las propuestas, sin riesgo. |
| F2 Aprobación | Ejecutor, idempotencia, Pendiente, historial, envío desde el panel. | Ejecución confiable. |
| F3 Equipo | Preguntas al panel y a personas del equipo, seguimiento, reglas aprendidas. | Dudas y esperas. |
| F4 Automático | Por tipo de paso, habilitado solo cuando `aprobaciones` muestre un porcentaje alto sin ediciones. | Autonomía medida. |

## 11. Decisiones

### Tomadas (28/11/2026)

- Stack: TypeScript + Postgres, sobre Bun (pedido del 29/11/2026: "te pedi que uses bun, nada de node").
- Hosting: servidor propio con Dokploy.
- WhatsApp: WAHA propio, aceptando el riesgo de bloqueo del número. Queda aislado detrás de `Mensajeria` para poder pasar a la API oficial. **No se usa la conexión de WhatsApp de PampaServers** (confirmado después de leer su API): nuestros mensajes no van a aparecer en el chat `/tickets` del sistema.
- PampaServers: se analiza a partir de su documentación, que se agrega al repo sin credenciales.
- Grupos: por ahora el agente no lee ni escribe en grupos de WhatsApp. Al equipo se le escribe solo por chat individual.

### Pendientes

- Registrar pagos y pasar a despacho no están disponibles con la API key. Están las preguntas para PampaServers en el análisis.
- Ventana de agrupado y plazo de seguimiento.
- Lista cerrada de "decisiones de plata" que el agente nunca toma solo.
