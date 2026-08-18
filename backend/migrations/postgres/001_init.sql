-- =========================================================
-- Schema PostgreSQL — tradução 1:1 do modelo relacional usado em
-- src/db/schema.sql (SQLite), para quando o volume de uso realmente
-- exigir um banco gerenciado com concorrência multi-processo/multi-
-- instância (ver docs/DEPLOY.md, seção "Quando migrar para Postgres").
--
-- Diferenças deliberadas em relação ao schema SQLite:
--  - INTEGER PRIMARY KEY AUTOINCREMENT -> GENERATED ALWAYS AS IDENTITY
--  - TEXT usado para datas ISO -> TIMESTAMPTZ (Postgres valida de verdade)
--  - datetime('now') -> now()
--  - Mantido TEXT para campos JSON simples (open_days, closed_dates,
--    metadata) em vez de JSONB, para minimizar mudanças na camada de
--    acesso (o código já faz JSON.parse/JSON.stringify manualmente).
--    Migrar para JSONB depois é uma melhoria segura e incremental.
-- =========================================================

BEGIN;

CREATE TABLE IF NOT EXISTS users (
  id              INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username        TEXT NOT NULL UNIQUE,
  email           TEXT NOT NULL UNIQUE,
  name            TEXT NOT NULL,
  password_hash   TEXT NOT NULL,
  role            TEXT NOT NULL CHECK (role IN ('admin','colaborador','vendedor')),
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until    TIMESTAMPTZ,
  last_login_at   TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS clients (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  phone       TEXT NOT NULL,
  vehicle     TEXT NOT NULL DEFAULT '',
  plate       TEXT,
  notes       TEXT,
  last_visit  DATE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_clients_name ON clients(name);

CREATE TABLE IF NOT EXISTS settings (
  id              INTEGER PRIMARY KEY CHECK (id = 1),
  whatsapp        TEXT NOT NULL DEFAULT '',
  address         TEXT NOT NULL DEFAULT '',
  phone_display   TEXT NOT NULL DEFAULT '',
  hours_display   TEXT NOT NULL DEFAULT '',
  open_days       TEXT NOT NULL DEFAULT '[1,2,3,4,5,6]',
  open_time       TEXT NOT NULL DEFAULT '08:00',
  close_time      TEXT NOT NULL DEFAULT '18:00',
  lunch_start     TEXT NOT NULL DEFAULT '12:00',
  lunch_end       TEXT NOT NULL DEFAULT '14:00',
  slot_step_min   INTEGER NOT NULL DEFAULT 30,
  max_per_slot    INTEGER NOT NULL DEFAULT 1,
  closed_dates    TEXT NOT NULL DEFAULT '[]',
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS services (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category    TEXT NOT NULL DEFAULT 'Auto Center',
  duration    INTEGER NOT NULL CHECK (duration > 0),
  icon        TEXT NOT NULL DEFAULT '',
  active      BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS bookings (
  id             TEXT PRIMARY KEY,
  client_id      TEXT REFERENCES clients(id),
  service_id     TEXT NOT NULL REFERENCES services(id),
  service_name   TEXT NOT NULL,
  date           DATE NOT NULL,
  time           TEXT NOT NULL,
  customer_name  TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  vehicle        TEXT NOT NULL,
  plate          TEXT,
  note           TEXT,
  status         TEXT NOT NULL DEFAULT 'pendente'
                 CHECK (status IN ('pendente','confirmado','em_atendimento','concluido','cancelado')),
  responsible_id INTEGER REFERENCES users(id),
  created_by     INTEGER REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_bookings_date_time ON bookings(date, time);
CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings(status);
CREATE INDEX IF NOT EXISTS idx_bookings_client ON bookings(client_id);

-- Índice parcial extra (não existe em SQLite): acelera a checagem de
-- disponibilidade de slot (a query mais quente do sistema), pois cobre
-- exatamente o filtro usado em bookingService.js (data+horário+status
-- diferente de cancelado).
CREATE INDEX IF NOT EXISTS idx_bookings_slot_active ON bookings(date, time) WHERE status != 'cancelado';

CREATE TABLE IF NOT EXISTS audit_log (
  id            INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id    TEXT NOT NULL,
  actor_user_id INTEGER,
  actor_label   TEXT,
  action        TEXT NOT NULL,
  resource_type TEXT,
  resource_id   TEXT,
  result        TEXT NOT NULL CHECK (result IN ('success','failure')),
  ip            TEXT,
  metadata      TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_created_at ON audit_log(created_at);
CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_log(actor_user_id);

CREATE TABLE IF NOT EXISTS login_attempts (
  id         INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username   TEXT NOT NULL,
  ip         TEXT NOT NULL,
  success    BOOLEAN NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_login_attempts_username_time ON login_attempts(username, created_at);
CREATE INDEX IF NOT EXISTS idx_login_attempts_ip_time ON login_attempts(ip, created_at);

-- Sessões: com Postgres, o session store passa a ser connect-pg-simple
-- (biblioteca madura e mantida) em vez do store SQLite customizado em
-- src/db/sessionStore.js — por isso a tabela usa o formato que essa
-- biblioteca espera (sid/sess/expire), não o mesmo formato do store
-- customizado.
CREATE TABLE IF NOT EXISTS session (
  sid    TEXT PRIMARY KEY,
  sess   JSON NOT NULL,
  expire TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_session_expire ON session(expire);

COMMIT;
