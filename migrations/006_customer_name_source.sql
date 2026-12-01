-- Nombre de la clienta (v0.3 S9): de dónde viene (agenda del celular, perfil de WhatsApp o PampaServers) y cuándo se consultó por última vez.
ALTER TABLE customers
  ADD COLUMN name_source text CHECK (name_source IN ('saved', 'profile', 'backoffice')),
  ADD COLUMN name_checked_at timestamptz;
UPDATE customers SET name_source = 'backoffice' WHERE name IS NOT NULL;
