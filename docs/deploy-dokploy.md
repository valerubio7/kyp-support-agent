# Desplegar en Dokploy (prueba con dominio traefik.me)

El panel sale por HTTP simple con un dominio de prueba `*.traefik.me`. WAHA **no** se expone: el QR se escanea por túnel SSH.

## 1. Conectar GitHub
1. En Dokploy: **Settings → Git → GitHub** y creá la GitHub App.
2. Dale acceso al repositorio `kyp-support-agent`.

## 2. Crear el servicio
1. **Projects → Create Project**, y dentro **Create Service → Compose**.
2. Source: **GitHub**, tu repo, branch `main`.
3. Compose path: `docker-compose.yml`. Guardá.

## 3. Variables (pestaña Environment)
Generá los secretos con `openssl rand -hex 24` (uno distinto por variable). Para el hash del panel, en tu máquina: `bun run hash-password` y **duplicá cada `$`** (`$$`), porque compose interpreta el `$`.

```
POSTGRES_PASSWORD=<openssl rand -hex 24>
WAHA_API_KEY=<openssl rand -hex 24>
WAHA_HMAC_KEY=<openssl rand -hex 24>
WAHA_DASHBOARD_USERNAME=admin
WAHA_DASHBOARD_PASSWORD=<openssl rand -hex 24>
PANEL_PASSWORD_HASH=<hash con cada $ doblado>
SESSION_SECRET=<openssl rand -hex 32>
PANEL_INSECURE_COOKIE=true
DEEPSEEK_API_KEY=...
PAMPASERVERS_URL=https://...
PAMPASERVERS_API_KEY=...
GROQ_API_KEY=...            # puede ser un placeholder si todavía no hay audios
# Opcionales
DEEPSEEK_MODEL=deepseek-flash
MEDIA_MAX_BYTES=104857600
```

`PANEL_INSECURE_COOKIE=true` es necesario porque traefik.me es HTTP sin TLS (si no, el login no guarda la sesión).

## 4. Dominio
1. Pestaña **Domains → Add Domain**: servicio `app`, puerto `3000`.
2. Generá el dominio `traefik.me` con el botón de Dokploy. **HTTPS apagado**.

## 5. Deploy y verificación
1. Apretá **Deploy**.
2. En **Logs** buscá "Migraciones aplicadas" y "Escuchando".
3. Abrí `http://<tu-dominio>.traefik.me` e iniciá sesión con la contraseña del panel.

## 6. Vincular WhatsApp (túnel SSH)
1. En tu máquina: `ssh -L 3001:127.0.0.1:3001 usuario@servidor`
2. Abrí `http://localhost:3001/dashboard` e ingresá con `WAHA_DASHBOARD_USERNAME` / `WAHA_DASHBOARD_PASSWORD`.
3. En **Workers**, editá el worker y cargá la `WAHA_API_KEY`.
4. Iniciá la sesión `default` y escaneá el QR con el teléfono oficial (WhatsApp → Dispositivos vinculados).

## 7. Opcional: empezar a contar desde ahora
Para ignorar el historial previo: en Dokploy abrí **Docker → contenedor `app` → Terminal** y ejecutá `bun run reset-inbox --yes`.

## 8. Pasar a un dominio real con HTTPS
Cambiá `PANEL_INSECURE_COOKIE=false`, agregá el dominio en **Domains** con HTTPS (Let's Encrypt) y volvé a desplegar.
