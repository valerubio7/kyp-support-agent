-- Ajustes clave/valor de la app (p. ej. agent_since: el agente ignora lo enviado antes de ese instante).
CREATE TABLE app_settings (
  key         text PRIMARY KEY,
  value       text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
