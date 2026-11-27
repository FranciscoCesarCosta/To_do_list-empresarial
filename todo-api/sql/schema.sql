-- Esquema da todo-api (PostgreSQL / Supabase).
-- Pode rodar quantas vezes quiser: usa IF NOT EXISTS e não apaga dados.
-- Como aplicar: "npm run db:init" ou cole no SQL Editor do Supabase.

-- Usuários: agora o login é feito pela PRÓPRIA API (antes era o Keycloak).
-- A senha nunca é guardada: guardamos só o hash (scrypt + salt).
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username      TEXT        NOT NULL UNIQUE,
  name          TEXT        NOT NULL,
  password_hash TEXT        NOT NULL,
  role          TEXT        NOT NULL CHECK (role IN ('gerente', 'funcionario')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Mesma tabela da versão anterior (compatível com os dados que já existem no Supabase).
CREATE TABLE IF NOT EXISTS tasks (
  id          INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title       TEXT        NOT NULL,
  description TEXT,
  assigned_to TEXT        NOT NULL,  -- username do funcionário (users.username)
  created_by  TEXT        NOT NULL,  -- username do gerente que criou
  completed   BOOLEAN     NOT NULL DEFAULT false,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tasks_assigned_to ON tasks (assigned_to);

-- SEGURANÇA NO SUPABASE: com RLS ligado e nenhuma policy, a API REST automática
-- do Supabase não acessa as tabelas. Nossa API conecta como "postgres" e ignora o RLS.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
