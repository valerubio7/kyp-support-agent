# SUPPORT AGENT  — Definición de producto

Nov 20, 2026 · @Katia

## Resumen

K&P SUPPORT AGENT es un panel web donde el equipo de atención resuelve los mensajes de WhatsApp de las clientas sin abrir WhatsApp ni el sistema de gestión. Por cada clienta, un agente de IA lee toda la conversación, consulta el sistema y propone un plan de pasos y una respuesta con la voz de Katia. Una persona aprueba, modifica o deja pendiente, y recién ahí el sistema ejecuta.

La maqueta navegable está en [K&P Estudio — Maqueta de atención al cliente](https://claude.ai/artifact/7ktwwc6CwL7t8HiK7G6Ur1). (conceptual, la version final debe ser distinta y mejor, que esta maqueta no te limite a lo que quieras crear.)

## Problema y usuarios

Hoy la atención se hace con la extensión de Claude manejando el navegador: lee un chat de WhatsApp Web, entra al sistema, carga datos y redacta la respuesta, de a un mensaje por vez. Es lento, depende de que alguien le indique cada paso y pierde el contexto entre un mensaje y otro de la misma clienta.

El producto reemplaza ese trabajo manual por una bandeja de propuestas ya resueltas, listas para aprobar.

Hay un único usuario: quien atiende. Revisa propuestas, aprueba, modifica o deja pendiente, le escribe a mano a una clienta, y configura la voz y las reglas. No hay sistema de usuarios, roles ni permisos por ahora.

La clienta no ve el panel. Sigue escribiendo por WhatsApp y tiene que sentir que le responde Katia.

## Conceptos

El sistema gira alrededor de la clienta, no del mensaje: cada clienta tiene un hilo y, mientras haya algo por resolver, un caso con su plan.

| Concepto | Qué es |
| --- | --- |
| Clienta | Una persona identificada por su teléfono y vinculada a su ficha en el sistema de gestión. |
| Hilo | Todos los mensajes con esa clienta, en orden: textos, imágenes leídas y audios transcriptos, de ella y del equipo. |
| Caso | Lo que esa clienta necesita ahora. Hay un solo caso abierto por clienta. Nunca se elimina. |
| Plan | La lista ordenada de pasos para resolver el caso. Se actualiza con cada mensaje nuevo. |
| Paso | Una acción concreta, con sus datos exactos (monto, cuenta, operación, pedido). |
| Tramo | Los pasos que se pueden ejecutar ahora, hasta el próximo paso de espera. Se aprueba por tramos. |

### Estados de un caso

| Estado | Significa | Cómo sale de ahí |
| --- | --- | --- |
| Por revisar | Hay una propuesta esperando a una persona. | Aprobar, modificar o dejar pendiente. |
| Necesita respuesta | El agente no sabe algo o no puede elegir solo, y le pregunta a quien está en el panel. | La persona responde o elige una opción, y el agente arma la propuesta. |
| Esperando a la clienta | Se ejecutó un tramo y el plan sigue cuando ella responda. | Llega su mensaje y vuelve a Por revisar. |
| Esperando al equipo | Se le preguntó algo a una persona del equipo por WhatsApp. | Llega la respuesta y vuelve a Por revisar. |
| Pendiente | No se puede aprobar: se resuelve por fuera del agente. | Marcar como hecho o volver a revisar. |
| Resuelto | Se ejecutó todo el plan. | Un mensaje nuevo abre un caso nuevo. |

### Tipos de paso

| Tipo | Ejemplo | Aprobación |
| --- | --- | --- |
| Consulta al sistema | Revisar saldo, estado del pedido, si un pago ya está cargado. | No pide: el agente la hace sola. |
| Modifica el sistema | Registrar un pago, pasar a despacho, cargar datos de envío. | Siempre, salvo modo automático. |
| Mensaje a la clienta | La respuesta, con la voz de Katia. | Siempre, salvo modo automático. |
| Mensaje al equipo | Preguntarle a una compañera, avisarle a Katia. Solo a personas, nunca a grupos. | Siempre, salvo modo automático. |
| Tarea manual | Algo que la API del sistema no permite y la persona hace a mano en PampaServers: registrar un pago, pasar a despacho. El panel muestra los datos exactos y la persona marca "Hecho". | La persona la hace; después el sistema verifica que quedó hecha. |
| Pregunta en el panel | El agente le pregunta directamente a quien está atendiendo. | No aplica: la pregunta aparece en el caso. |
| Espera | Esperar el comprobante de la clienta o la respuesta del equipo. | No aplica: pausa el plan. |


## Reglas de comportamiento

El agente lee con libertad y escribe solo con aprobación.

1. **Acceso.** El agente puede usar todas las acciones del sistema de gestión que tendría un usuario. Las consultas las hace sin pedir permiso; todo lo que modifica algo o envía un mensaje queda como paso del plan.
2. **Contexto.** Antes de proponer, lee todo el hilo de la clienta y su plan vigente. No vuelve a saludar ni a preguntar lo que ya se habló.
3. **Mensaje nuevo.** Cada mensaje de la clienta actualiza "qué quiere ahora" y el plan. Los pasos ya ejecutados se conservan; los que no, se rehacen.
4. **Agrupado.** Si la clienta manda varios mensajes seguidos, se tratan juntos.
5. **Aprobación por tramos.** Se aprueba lo que se puede ejecutar ahora. Después de una espera, los pasos siguientes vuelven a pedir aprobación con los datos reales.
6. **Plan desactualizado.** Si el plan cambió mientras esperaba aprobación, el panel avisa y no ejecuta la versión vieja.
7. **Ejecución.** Los pasos corren en orden y el mensaje a la clienta va último. Antes de cada cambio se vuelve a verificar la condición. Si un paso falla, se frena y el caso pasa a Pendiente.
8. **Sin duplicados.** Aprobar dos veces no ejecuta dos veces.
9. **Dudas.** Si falta un dato, no sabe la respuesta o la decisión es de plata, el agente no inventa ni elige. Tiene tres caminos: preguntarle a quien está en el panel, preguntarle por WhatsApp a una persona del equipo, o preguntarle a la clienta. Elige el más corto: primero el panel, después el equipo. Mientras espera, puede proponer avisarle a la clienta que lo está averiguando. La respuesta que recibe se puede guardar como regla para no volver a preguntar lo mismo.
10. **Voz.** Todo mensaje a la clienta sale con la personalidad configurada y respeta las reglas del negocio activas.
11. **Seguimiento.** Un caso en espera sin respuesta después de un tiempo genera una propuesta de seguimiento.
12. **Registro.** Toda ejecución queda en el historial.

## Fuera de alcance en la primera versión

La primera versión funciona siempre con aprobación humana y sobre un solo número de WhatsApp.

- Modo automático: la pantalla existe, pero no ejecuta nada sin aprobación hasta medir cuántas propuestas se aprueban sin cambios.
- Atención de otros canales (TikTok, Instagram).
- Venta proactiva o recaptación de clientas.
- Grupos de WhatsApp: el agente no lee ni escribe en grupos. Los mensajes de grupos se ignoran.
- Guías de envío: están en un grupo de WhatsApp y las envía una persona por fuera del agente. El agente no las busca, no las espera y no las promete.
- Métricas y reportes.
- Reemplazar el sistema de gestión: el panel lo usa, no lo sustituye.

## Casos de ejemplo

Estos cinco casos son los de la maqueta y sirven como pruebas: si el sistema los resuelve así, funciona.

| Situación | Qué tiene que hacer el sistema |
| --- | --- |
| Manda un comprobante y dice que sigue comprando. Ayer ya había mandado otro. | Detecta que el de ayer está cargado y el de hoy no. Propone registrar el pago de hoy y responder dejando la bolsa abierta. |
| Dice "cierro bolsa" y el comprobante que mandó anoche no está cargado. | Propone registrar el pago, verificar saldo en cero y datos de envío, pasar a despacho y avisarle, sin prometer día de salida. |
| Dice "cierro bolsa" y no mandó comprobante. | Propone pedirle el comprobante y queda Esperando a la clienta. Cuando llega, recuerda que ya pidió cerrar y propone cargar el pago y despachar. |
| Pregunta por audio si ya salió su pedido. | Transcribe el audio, consulta el estado y propone responder si salió y cuándo, según el sistema. No envía la guía: la manda una persona por fuera del agente. |
| Paga el total sin descontar la seña. | Propone registrar el pago y pregunta a la persona qué ofrecerle con el saldo a favor, con opciones. |
| Pregunta algo que no está en el sistema ni en las reglas (por ejemplo, si su paquete ya se armó). | Primero le pregunta a quien está en el panel. Si no lo sabe, propone consultarle a la persona del equipo que maneja los despachos y avisarle a la clienta que lo está averiguando. Queda Esperando al equipo y, cuando contestan, propone la respuesta. |
| La persona le pregunta algo al agente desde el panel (por ejemplo, cuánto debe una clienta). | Consulta el sistema y responde en el momento, sin armar un caso. |

Faltan sumar casos reales de: cambio de talle o color, reclamo por falla, clienta nueva, datos de envío y cancelación.

## Decisiones y preguntas abiertas

### Decididas

- Un caso por clienta, con plan que se actualiza; no un caso por mensaje.
- No existe rechazar ni eliminar: lo que no se aprueba queda Pendiente.
- El agente tiene acceso a todas las acciones del sistema, con aprobación para todo lo que modifica.
- La primera versión es manual: toda ejecución pasa por una persona.
- WhatsApp se conecta con WAHA, aislado detrás de una capa propia para poder cambiarlo. Desde la versión 2026.6.1 es totalmente gratuito, incluidos imágenes, audios y sesiones ilimitadas ([fuente](https://waha.devlike.pro/docs/how-to/waha-plus)).
- El modelo será DeepSeek, por API y reemplazable. Su modelo Flash acepta imágenes y uso de herramientas desde septiembre de 2026 ([fuente](https://api-docs.deepseek.com/guides/vision)).
- La transcripción de audios es obligatoria en la primera versión. Falta elegir con qué servicio.

* Un único usuario, sin sistema de usuarios, roles ni permisos.
* Una bolsa pasa a despacho solo cuando la clienta dice que la cierra. Pagar el saldo completo no alcanza.
* Por ahora el agente no se usa en grupos de WhatsApp: ni los lee ni les escribe. Al equipo se le escribe solo por chat individual.

### Abiertas

- [ ] Qué permite la API de PampaServers: investigar a fondo qué se puede leer y qué se puede modificar (pagos, despacho, cambios y cancelación de pedidos, datos de envío) y con qué autenticación. La documentación está en el panel, en Mi perfil → Docs.
- [ ] Cómo se reciben los mensajes entrantes de WhatsApp y si conviene usar la conexión que ya tiene el sistema o levantar una propia.
- [ ] Probar DeepSeek con comprobantes reales: lee bien monto, cuenta y número de operación?
- [ ] Con qué servicio se transcriben los audios.
- [ ] Cuánto tiempo sin respuesta dispara un seguimiento.
- [ ] Qué pasa con los mensajes que el equipo manda desde el celular, por fuera del panel.
- [ ] A quién se le pregunta qué: hace falta una lista de personas del equipo con los temas de cada una.
- [ ] Cómo reconoce el agente que un mensaje de una persona del equipo es la respuesta a su pregunta.
