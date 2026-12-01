-- Panel (v0.3): aprobaciones (una por plan: aprobar dos veces registra una), respuestas a preguntas del panel
-- y la última versión del plan que el panel vio (para marcar "el plan cambió").
ALTER TABLE cases ADD COLUMN last_viewed_plan_version int NOT NULL DEFAULT 0;

CREATE TABLE approvals (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  case_id       bigint NOT NULL REFERENCES cases(id),
  plan_id       bigint NOT NULL UNIQUE REFERENCES plans(id),
  plan_version  int NOT NULL,
  approved_at   timestamptz NOT NULL DEFAULT now(),
  proposed      jsonb NOT NULL,
  approved      jsonb NOT NULL,
  edited        boolean NOT NULL DEFAULT false
);

-- Una respuesta por pregunta (paso panel_question); responder de nuevo la reemplaza.
CREATE TABLE panel_answers (
  step_id      bigint PRIMARY KEY REFERENCES steps(id),
  case_id      bigint NOT NULL REFERENCES cases(id),
  answer       text NOT NULL,
  answered_at  timestamptz NOT NULL DEFAULT now()
);
