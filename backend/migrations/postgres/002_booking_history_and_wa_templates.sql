-- =========================================================
-- 002 — Histórico de atendimento + modelos de mensagem
--
-- Estas estruturas foram criadas depois da 001_init.sql. Em vez de
-- editar a 001 (que pode já ter sido aplicada em um banco com dados
-- reais), adicionamos uma migration nova — este é o ponto do
-- versionamento: um banco já existente evolui sem ser recriado.
--
-- Tudo aqui é idempotente (IF NOT EXISTS): rodar de novo não dá erro
-- e não altera nada, o que permite executar as migrations a cada
-- deploy com segurança.
-- =========================================================

BEGIN;

-- Histórico de etapas do atendimento (não do cliente).
-- Deliberadamente NÃO duplica dados pessoais: nome/telefone já vivem em
-- bookings/clients. Guarda apenas quem alterou, para responsabilização.
CREATE TABLE IF NOT EXISTS booking_status_history (
  id            INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_id    TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  from_status   TEXT,                    -- NULL na criação do agendamento
  to_status     TEXT NOT NULL,
  changed_by    INTEGER REFERENCES users(id),
  changed_label TEXT,
  note          TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_booking_history_booking
  ON booking_status_history(booking_id, created_at);

-- Modelos de mensagem de WhatsApp por etapa (JSON).
-- Vazio = usar os modelos padrão de services/whatsappService.js.
ALTER TABLE settings ADD COLUMN IF NOT EXISTS wa_templates TEXT NOT NULL DEFAULT '';

COMMIT;
