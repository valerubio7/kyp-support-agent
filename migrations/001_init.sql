CREATE TABLE clientas (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  telefono    text UNIQUE,
  wa_lid      text UNIQUE,
  nombre      text,
  gestion_id  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE contactos_equipo (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nombre      text NOT NULL,
  telefono    text NOT NULL UNIQUE,
  temas       text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE mensajes (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  wa_id           text NOT NULL UNIQUE,
  clienta_id      bigint REFERENCES clientas(id),
  contacto_id     bigint REFERENCES contactos_equipo(id),
  direccion       text NOT NULL CHECK (direccion IN ('entrante', 'saliente')),
  origen          text NOT NULL CHECK (origen IN ('clienta', 'equipo', 'panel', 'celular', 'agente')),
  tipo            text NOT NULL CHECK (tipo IN ('texto', 'imagen', 'audio', 'documento', 'otro')),
  texto           text,
  transcripcion   text,
  media_ref       text,
  cita_wa_id      text,
  media_mimetype  text,
  media_filename  text,
  media_path      text,
  media_error     text,
  enviado_at      timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX mensajes_clienta_idx ON mensajes (clienta_id, enviado_at);
