CREATE TABLE customers (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  phone           text UNIQUE,
  whatsapp_lid    text UNIQUE,
  name            text,
  backoffice_id   text,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE team_contacts (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        text NOT NULL,
  phone       text NOT NULL UNIQUE,
  topics      text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE messages (
  id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  whatsapp_id         text NOT NULL UNIQUE,
  customer_id         bigint REFERENCES customers(id),
  team_contact_id     bigint REFERENCES team_contacts(id),
  direction           text NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  origin              text NOT NULL CHECK (origin IN ('customer', 'team', 'panel', 'phone', 'agent')),
  kind                text NOT NULL CHECK (kind IN ('text', 'image', 'audio', 'document', 'other')),
  body                text,
  transcript          text,
  media_ref           text,
  quoted_whatsapp_id  text,
  media_mimetype      text,
  media_filename      text,
  media_path          text,
  media_error         text,
  sent_at             timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX messages_customer_idx ON messages (customer_id, sent_at);
