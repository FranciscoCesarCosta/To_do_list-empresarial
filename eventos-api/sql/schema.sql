-- Esquema da eventos-api (PostgreSQL / Supabase). Pode rodar quantas vezes quiser.
-- Como aplicar: "npm run db:init" ou cole no SQL Editor do Supabase.

-- Um "evento" pode ser de dois tipos:
--   agenda -> cadastrado pelo gerente (reunião, treinamento...). Pode ser editado/excluído.
--   tarefa -> registrado AUTOMATICAMENTE quando chega uma mensagem da todo-api pelo RabbitMQ
--             (tarefa criada, concluída, reaberta ou excluída). Funciona como um histórico.
CREATE TABLE IF NOT EXISTS events (
  id          INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  type        TEXT        NOT NULL CHECK (type IN ('agenda', 'tarefa')),
  title       TEXT        NOT NULL,
  description TEXT,
  event_date  TIMESTAMPTZ,          -- quando o evento acontece (agenda)
  location    TEXT,                 -- onde (agenda)
  action      TEXT,                 -- tipo da mensagem recebida, ex.: tarefa.concluida
  task_id     INTEGER,              -- id da tarefa na todo-api
  assigned_to TEXT,                 -- funcionário da tarefa
  created_by  TEXT        NOT NULL, -- quem fez a mudança
  message_id  TEXT UNIQUE,          -- id da mensagem do RabbitMQ: impede gravar a mesma mensagem 2x
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_events_type ON events (type);

-- Mesmo motivo da todo-api: bloqueia a API REST automática do Supabase.
ALTER TABLE events ENABLE ROW LEVEL SECURITY;
