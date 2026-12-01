# kyp-support-agent

Agente de atención por WhatsApp para KYP. Diseño en `docs/diseno-tecnico.md`; entregas en `odd/tasks/`.

## Desarrollo

Requiere Bun (>= 1.4) y Docker.

```bash
bun install
bun run typecheck    # tsc --noEmit (solo chequeo de tipos)
bun run test:docker  # levanta un Postgres descartable, corre `bun test` y lo baja
```

Los tests usan un Postgres real vía `TEST_DATABASE_URL` y dejan el schema vacío al empezar cada test.
`bun run test:docker` usa `docker-compose.test.yml` (`127.0.0.1:54329`, datos en tmpfs). Para usar tu propia base:
`TEST_DATABASE_URL=postgres://... bun test` (**borra el schema `public`**).

Para correr la app local: copiá `.env.example` a `.env`, descomentá las variables del final y `bun run dev` (Bun carga `.env` solo).

## Estructura

`src/index.ts` arranca la app. `src/platform/` (config, db, migraciones, HTTP), `src/messaging/` (puerto neutral `port.ts` y adaptador WAHA en `waha/`) y `src/conversations/` (ingesta, media, puesta al día). Los tests en `test/` espejan esas carpetas. Detalle y módulos futuros en `docs/diseno-tecnico.md` §2.

## Agente en sombra

Cada mensaje de una clienta programa una replanificación a los 90 s; el agente (`src/agent/`) lee el hilo, consulta PampaServers (solo lecturas) y **propone** un plan que queda en la base. No ejecuta ni envía nada. La voz y las reglas se editan en `config/voice.md` (se lee en cada turno).
Para ver los planes: `DATABASE_URL=... bun run cases <teléfono|all>` (solo lectura).

Para vaciar la bandeja y empezar a contar desde ahora: `DATABASE_URL=... bun run reset-inbox --yes`. Borra casos, planes, aprobaciones y respuestas del panel (conserva mensajes y clientas) y fija `agent_since`: el agente ignora todo lo enviado antes, incluso lo que traiga la puesta al día. Sin `--yes` solo muestra qué borraría.

## Variables de entorno

| Variable | Uso |
| --- | --- |
| `POSTGRES_PASSWORD` | Contraseña de Postgres (compose arma `DATABASE_URL`). |
| `WAHA_API_KEY` | Clave de la API de WAHA (header `X-Api-Key`). |
| `GROQ_API_KEY` | Clave de Groq para transcribir audios (`whisper-large-v3-turbo`, español). Obligatoria. |
| `DEEPSEEK_API_KEY` | Clave de DeepSeek para el agente. Obligatoria. |
| `DEEPSEEK_MODEL` | Modelo del agente (default `deepseek-flash`, el que acepta imágenes y herramientas). Opcional. |
| `PAMPASERVERS_URL` | URL base de PampaServers (lecturas). Obligatoria. |
| `PAMPASERVERS_API_KEY` | Clave de la API de PampaServers (header `X-API-Key`). Obligatoria. |
| `WAHA_SESSION` | Sesión de WAHA para la puesta al día al arrancar (default `default`). |
| `WAHA_HMAC_KEY` | Clave con la que WAHA firma los webhooks. |
| `WAHA_DASHBOARD_USERNAME` | Usuario del dashboard (y de Swagger) de WAHA. Obligatorio. |
| `WAHA_DASHBOARD_PASSWORD` | Contraseña del dashboard (y de Swagger) de WAHA. Obligatoria. |
| `PANEL_PASSWORD_HASH` | Hash (argon2id o bcrypt) de la contraseña única del panel. Obligatorio. Se genera con `bun run hash-password` (lee la contraseña por stdin, sin eco). Ojo: en `.env` de docker compose, escapá cada `$` del hash como `$$`. |
| `SESSION_SECRET` | Secreto para firmar la cookie de sesión del panel (mínimo 32 caracteres, p. ej. `openssl rand -hex 32`). Obligatorio. |
| `PANEL_INSECURE_COOKIE` | `true` quita `Secure` de la cookie: solo para desarrollo local por http (default `false`). |
| `TRUST_PROXY` | `true` confía en `X-Forwarded-For` (detrás de Traefik) para la IP del cliente. Default `false`; compose lo pone en `true`, y el override local en `false`. |
| `APP_PORT` | Puerto publicado de `app` en local, vía `docker-compose.override.yml` (default 3000). |
| `WAHA_PORT` | Puerto de WAHA en `127.0.0.1` del servidor (default 3001). |

La app exige `DATABASE_URL`, `WAHA_URL`, `WAHA_API_KEY`, `WAHA_HMAC_KEY`, `GROQ_API_KEY`, `DEEPSEEK_API_KEY`, `PAMPASERVERS_URL`, `PAMPASERVERS_API_KEY`, `MEDIA_DIR`, `PANEL_PASSWORD_HASH`, `SESSION_SECRET` (y opcionales `PANEL_INSECURE_COOKIE`, `PORT`, `DEEPSEEK_MODEL`, `WAHA_SESSION`, default `default`, y `MEDIA_MAX_BYTES`, tope por archivo de media, default 104857600 = 100 MB); si falta una, termina diciendo cuál.
Al arrancar aplica las migraciones pendientes de `migrations/`.

## Despliegue (Dokploy / docker compose)

`docker-compose.yml` define `app`, `waha` y `postgres` con volúmenes persistentes (`pgdata`, `waha_sessions`, `media`).
`app` solo se expone a Traefik (dominio en Dokploy); en local `docker-compose.override.yml` publica `APP_PORT`. Postgres no se publica y WAHA solo escucha en `127.0.0.1`.
Guía paso a paso para Dokploy: `docs/deploy-dokploy.md`.
`GET /health` devuelve `200 {"ok":true}` si la base responde, `503` si no.

## Vincular WhatsApp (WAHA)

WAHA no es público, así que se llega por túnel SSH:

```bash
ssh -L 3001:127.0.0.1:3001 usuario@servidor   # el puerto es WAHA_PORT
```

Abrí `http://localhost:3001/dashboard` y entrá con `WAHA_DASHBOARD_USERNAME`/`WAHA_DASHBOARD_PASSWORD`. En **Workers**, editá el worker y cargá la `WAHA_API_KEY`; después iniciá la sesión `default` y escaneá el QR
desde WhatsApp → Dispositivos vinculados. La sesión queda en el volumen `waha_sessions`.
El webhook global (`message.any`, firmado con HMAC, con reintentos) ya viene configurado por variables de entorno en compose.
