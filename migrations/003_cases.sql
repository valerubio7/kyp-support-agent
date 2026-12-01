CREATE TABLE cases (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id      bigint NOT NULL REFERENCES customers(id),
  status           text NOT NULL DEFAULT 'to_review'
                   CHECK (status IN ('to_review', 'needs_answer', 'waiting_customer', 'waiting_team', 'pending', 'resolved')),
  current_plan_id  bigint,
  pending_reason   text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

-- Un solo caso no resuelto por clienta. Los casos nunca se borran.
CREATE UNIQUE INDEX cases_one_open_per_customer ON cases (customer_id) WHERE status <> 'resolved';

CREATE TABLE plans (
  id                       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  case_id                  bigint NOT NULL REFERENCES cases(id),
  version                  int NOT NULL,
  wants_now                text NOT NULL,
  triggered_by_message_id  bigint REFERENCES messages(id),
  created_at               timestamptz NOT NULL DEFAULT now(),
  UNIQUE (case_id, version)
);

ALTER TABLE cases ADD CONSTRAINT cases_current_plan_fk FOREIGN KEY (current_plan_id) REFERENCES plans(id);

CREATE TABLE steps (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  plan_id          bigint NOT NULL REFERENCES plans(id),
  position         int NOT NULL,
  type             text NOT NULL,
  action           text,
  payload          jsonb NOT NULL DEFAULT '{}',
  status           text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved', 'running', 'done', 'failed')),
  inherited_from   bigint REFERENCES steps(id),
  UNIQUE (plan_id, position)
);

CREATE TABLE replan_queue (
  customer_id  bigint PRIMARY KEY REFERENCES customers(id),
  due_at       timestamptz NOT NULL,
  reason       text NOT NULL
);

CREATE INDEX replan_queue_due_idx ON replan_queue (due_at);
