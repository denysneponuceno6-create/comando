const crypto = require('crypto');
const db = require('../db');
const { AppError } = require('../middleware/errorHandler');
const { recordAudit } = require('./auditService');
const logger = require('../utils/logger');

/* =========================================================================
 * SQL — sempre parametrizado ($1, $2…). Nunca concatenar entrada do usuário.
 *
 * Notas de portabilidade SQLite -> PostgreSQL aplicadas aqui:
 *  - placeholders `?` / `@nome` viraram `$1, $2, ...`
 *  - `datetime('now')` virou `now()`
 *  - `active = 1` virou `active = true` (BOOLEAN de verdade)
 *  - "date" e "time" são nomes de tipo no PostgreSQL, por isso aparecem
 *    entre aspas duplas quando usados como nome de coluna
 * ========================================================================= */

const SQL_SETTINGS = 'SELECT * FROM settings WHERE id = 1';
const SQL_ACTIVE_SERVICE = 'SELECT * FROM services WHERE id = $1 AND active = true';
const SQL_ANY_SERVICE = 'SELECT * FROM services WHERE id = $1';
const SQL_CLIENT = 'SELECT * FROM clients WHERE id = $1';
const SQL_BOOKING = 'SELECT * FROM bookings WHERE id = $1';

const SQL_COUNT_SLOT = `
  SELECT COUNT(*)::int AS n FROM bookings
  WHERE "date" = $1 AND "time" = $2 AND status != 'cancelado'
`;
// Mesma contagem excluindo o próprio registro — usada na edição, para que um
// agendamento não conte como conflito contra si mesmo.
const SQL_COUNT_SLOT_EXCLUDING = `
  SELECT COUNT(*)::int AS n FROM bookings
  WHERE "date" = $1 AND "time" = $2 AND status != 'cancelado' AND id != $3
`;

const SQL_INSERT_BOOKING = `
  INSERT INTO bookings (id, client_id, service_id, service_name, "date", "time",
                        customer_name, customer_phone, vehicle, plate, note,
                        status, responsible_id, created_by)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
`;

const SQL_UPDATE_BOOKING = `
  UPDATE bookings SET client_id=$1, service_id=$2, service_name=$3, "date"=$4, "time"=$5,
    customer_name=$6, customer_phone=$7, vehicle=$8, plate=$9, note=$10,
    status=$11, responsible_id=$12, updated_at=now()
  WHERE id=$13
`;

const SQL_INSERT_HISTORY = `
  INSERT INTO booking_status_history (booking_id, from_status, to_status, changed_by, changed_label, note)
  VALUES ($1,$2,$3,$4,$5,$6)
`;

const SQL_HISTORY = `
  SELECT id, from_status, to_status, changed_label, note, created_at
  FROM booking_status_history
  WHERE booking_id = $1
  ORDER BY created_at ASC, id ASC
`;

function pad(n) { return String(n).padStart(2, '0'); }
function timeToMinutes(t) { const [h, m] = t.split(':').map(Number); return h * 60 + m; }

function buildDaySlots(settings) {
  const slots = [];
  let t = timeToMinutes(settings.open_time);
  const end = timeToMinutes(settings.close_time);
  const lunchStart = timeToMinutes(settings.lunch_start);
  const lunchEnd = timeToMinutes(settings.lunch_end);
  while (t + settings.slot_step_min <= end) {
    const inLunch = t >= lunchStart && t < lunchEnd;
    if (!inLunch) slots.push(`${pad(Math.floor(t / 60))}:${pad(t % 60)}`);
    t += settings.slot_step_min;
  }
  return slots;
}

/**
 * PROTEÇÃO DE CONCORRÊNCIA — o ponto mais importante desta migração.
 *
 * No SQLite, "contar as reservas e depois inserir" dentro de uma transação
 * era seguro porque o banco serializava tudo em uma única conexão: duas
 * requisições simultâneas nunca se intercalavam.
 *
 * NO POSTGRESQL ISSO NÃO VALE. Com várias conexões do pool e o nível de
 * isolamento padrão (READ COMMITTED), duas transações concorrentes podem
 * executar o COUNT ao mesmo tempo, ambas verem "0 reservas" e ambas
 * inserirem — resultando em reserva dupla do mesmo horário. Migrar o banco
 * sem tratar isso reintroduziria, silenciosamente, exatamente o bug que a
 * transação existia para evitar.
 *
 * Solução: um LOCK CONSULTIVO por slot (data+horário). A primeira
 * transação que chega adquire o lock daquele horário específico; qualquer
 * outra transação tentando o MESMO horário espera até a primeira terminar,
 * e então enxerga a contagem já atualizada. Horários diferentes têm locks
 * diferentes, então não há perda de paralelismo no uso normal.
 *
 * `pg_advisory_xact_lock` é liberado automaticamente no COMMIT/ROLLBACK —
 * não há risco de lock vazado se a transação falhar no meio.
 */
async function lockSlot(tx, date, time) {
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`slot:${date}:${time}`]);
}

/**
 * Verifica se o slot tem capacidade livre, respeitando max_per_slot.
 * DEVE ser chamada depois de lockSlot() e dentro da mesma transação.
 */
async function assertSlotAvailable(tx, date, time, excludeId) {
  const settings = (await tx.query(SQL_SETTINGS)).rows[0];
  const { rows } = excludeId
    ? await tx.query(SQL_COUNT_SLOT_EXCLUDING, [date, time, excludeId])
    : await tx.query(SQL_COUNT_SLOT, [date, time]);
  if (rows[0].n >= settings.max_per_slot) {
    throw new AppError('SLOT_UNAVAILABLE', 'Esse horário já atingiu o limite de agendamentos. Escolha outro horário.', 409);
  }
}

/**
 * Cria um agendamento pelo site público, de forma segura e atômica.
 *
 * Passos (todos no backend, nunca confiando no frontend):
 *  1. Carrega configurações e serviço reais do banco (ignora nome/duração
 *     que o cliente tenha enviado).
 *  2. Valida que a data/horário pertence à grade vigente (dias de
 *     funcionamento, almoço, horário de abertura, datas fechadas).
 *  3. Dentro de UMA TRANSAÇÃO, trava o slot, reconta as reservas e só
 *     insere se ainda houver capacidade.
 *  4. Registra auditoria do resultado.
 */
async function createBooking(input, ctx) {
  try {
    const booking = await db.transaction(async (tx) => {
      const settings = (await tx.query(SQL_SETTINGS)).rows[0];
      const service = (await tx.query(SQL_ACTIVE_SERVICE, [input.serviceId])).rows[0];
      if (!service) throw new AppError('SERVICE_NOT_FOUND', 'Serviço inválido.', 400);

      const openDays = JSON.parse(settings.open_days);
      const closedDates = JSON.parse(settings.closed_dates);
      const dateObj = new Date(input.date + 'T00:00:00');
      if (Number.isNaN(dateObj.getTime())) throw new AppError('INVALID_DATE', 'Data inválida.', 400);

      const today = new Date(); today.setHours(0, 0, 0, 0);
      if (dateObj < today) throw new AppError('DATE_IN_PAST', 'Não é possível agendar em uma data passada.', 400);
      if (!openDays.includes(dateObj.getDay()) || closedDates.includes(input.date)) {
        throw new AppError('DAY_CLOSED', 'A loja não funciona nesta data.', 400);
      }

      const validSlots = buildDaySlots(settings);
      if (!validSlots.includes(input.time)) throw new AppError('INVALID_SLOT', 'Horário inválido.', 400);

      await lockSlot(tx, input.date, input.time);
      await assertSlotAvailable(tx, input.date, input.time, null);

      const id = 'CMD-' + crypto.randomBytes(4).toString('hex').toUpperCase().slice(0, 5);
      await tx.query(SQL_INSERT_BOOKING, [
        id, input.clientId || null, service.id, service.name, input.date, input.time,
        input.customerName, input.customerPhone, input.vehicle, input.plate || null,
        input.note || null, 'pendente', input.responsibleId || null, input.createdBy || null,
      ]);

      await tx.query(SQL_INSERT_HISTORY, [id, null, 'pendente', input.createdBy || null, ctx.actorLabel || null, input.note || null]);

      return { id, service: service.name, date: input.date, time: input.time };
    });

    recordAudit({
      requestId: ctx.requestId, actorUserId: ctx.actorUserId, actorLabel: ctx.actorLabel,
      action: 'appointment.created', resourceType: 'booking', resourceId: booking.id, result: 'success', ip: ctx.ip,
    });
    return booking;
  } catch (err) {
    recordAudit({
      requestId: ctx.requestId, actorUserId: ctx.actorUserId, actorLabel: ctx.actorLabel,
      action: 'appointment.create_failed', result: 'failure', ip: ctx.ip,
      metadata: { code: err.code || 'UNKNOWN' },
    });
    if (!err.isAppError) {
      logger.error({ requestId: ctx.requestId, err: { message: err.message } }, 'Falha inesperada ao criar agendamento');
    }
    throw err;
  }
}

/** Histórico completo de um atendimento, do mais antigo ao mais recente. */
async function getBookingHistory(bookingId) {
  return db.all(SQL_HISTORY, [bookingId]);
}

/**
 * Criação de agendamento pelo painel interno (colaborador/admin).
 * A equipe define o horário livremente (pode agendar fora da grade do
 * site), mas cliente e serviço continuam sendo revalidados no banco.
 */
async function createInternalBooking(input, ctx) {
  try {
    const id = await db.transaction(async (tx) => {
      const client = (await tx.query(SQL_CLIENT, [input.clientId])).rows[0];
      if (!client) throw new AppError('CLIENT_NOT_FOUND', 'Cliente inválido.', 400);
      const service = (await tx.query(SQL_ANY_SERVICE, [input.serviceId])).rows[0];
      if (!service) throw new AppError('SERVICE_NOT_FOUND', 'Serviço inválido.', 400);

      await lockSlot(tx, input.date, input.time);
      await assertSlotAvailable(tx, input.date, input.time, null);

      const novoId = 'AG-' + crypto.randomBytes(3).toString('hex').toUpperCase();
      const status = input.status || 'pendente';
      await tx.query(SQL_INSERT_BOOKING, [
        novoId, client.id, service.id, service.name, input.date, input.time,
        client.name, client.phone, client.vehicle, client.plate || null,
        input.notes || null, status, input.responsibleId || null, ctx.actorUserId || null,
      ]);

      // Primeira entrada do histórico: a criação do atendimento.
      await tx.query(SQL_INSERT_HISTORY, [novoId, null, status, ctx.actorUserId || null, ctx.actorLabel || null, input.notes || null]);

      return novoId;
    });

    recordAudit({ requestId: ctx.requestId, actorUserId: ctx.actorUserId, actorLabel: ctx.actorLabel, action: 'appointment.created', resourceType: 'booking', resourceId: id, result: 'success', ip: ctx.ip });
    return db.one(SQL_BOOKING, [id]);
  } catch (err) {
    recordAudit({
      requestId: ctx.requestId, actorUserId: ctx.actorUserId, actorLabel: ctx.actorLabel,
      action: 'appointment.create_failed', result: 'failure', ip: ctx.ip,
      metadata: { code: err.code || 'UNKNOWN' },
    });
    if (!err.isAppError) {
      logger.error({ requestId: ctx.requestId, err: { message: err.message } }, 'Falha inesperada ao criar agendamento interno');
    }
    throw err;
  }
}

async function updateInternalBooking(id, input, ctx) {
  try {
    await db.transaction(async (tx) => {
      const existing = (await tx.query(SQL_BOOKING, [id])).rows[0];
      if (!existing) throw new AppError('NOT_FOUND', 'Agendamento não encontrado.', 404);
      const client = (await tx.query(SQL_CLIENT, [input.clientId])).rows[0];
      if (!client) throw new AppError('CLIENT_NOT_FOUND', 'Cliente inválido.', 400);
      const service = (await tx.query(SQL_ANY_SERVICE, [input.serviceId])).rows[0];
      if (!service) throw new AppError('SERVICE_NOT_FOUND', 'Serviço inválido.', 400);

      // Agendamentos cancelados não disputam vaga, então não precisam de
      // checagem de capacidade. Nos demais casos, sempre recontamos
      // excluindo o próprio ID (manter o mesmo horário continua válido;
      // mudar de horário é validado de verdade).
      if (input.status !== 'cancelado') {
        await lockSlot(tx, input.date, input.time);
        await assertSlotAvailable(tx, input.date, input.time, id);
      }

      await tx.query(SQL_UPDATE_BOOKING, [
        client.id, service.id, service.name, input.date, input.time,
        client.name, client.phone, client.vehicle, client.plate || null,
        input.notes || null, input.status, input.responsibleId || null, id,
      ]);

      // Só registra histórico quando a ETAPA realmente mudou — salvar sem
      // trocar o status (ex.: corrigir a observação) não deve poluir o
      // histórico com entradas repetidas.
      if (existing.status !== input.status) {
        await tx.query(SQL_INSERT_HISTORY, [id, existing.status, input.status, ctx.actorUserId || null, ctx.actorLabel || null, input.notes || null]);
      }

      // Atendimento concluído reflete como "última visita" na ficha do cliente.
      if (input.status === 'concluido') {
        await tx.query('UPDATE clients SET last_visit = $1, updated_at = now() WHERE id = $2', [input.date, client.id]);
      }
    });

    recordAudit({ requestId: ctx.requestId, actorUserId: ctx.actorUserId, actorLabel: ctx.actorLabel, action: 'appointment.updated', resourceType: 'booking', resourceId: id, result: 'success', ip: ctx.ip });
    return db.one(SQL_BOOKING, [id]);
  } catch (err) {
    recordAudit({
      requestId: ctx.requestId, actorUserId: ctx.actorUserId, actorLabel: ctx.actorLabel,
      action: 'appointment.update_failed', resourceType: 'booking', resourceId: id, result: 'failure', ip: ctx.ip,
      metadata: { code: err.code || 'UNKNOWN' },
    });
    if (!err.isAppError) {
      logger.error({ requestId: ctx.requestId, err: { message: err.message } }, 'Falha inesperada ao editar agendamento interno');
    }
    throw err;
  }
}

/**
 * Alteração RÁPIDA de etapa do atendimento.
 *
 * Separada de updateInternalBooking porque o fluxo do balcão é outro: o
 * colaborador só quer mover o atendimento de etapa, sem reenviar o
 * formulário inteiro — o que evita sobrescrever, sem querer, campos que
 * outro colaborador acabou de alterar.
 *
 * Não mexe em data/horário, então não precisa travar nem revalidar o slot.
 */
async function changeBookingStatus(id, newStatus, ctx) {
  try {
    const resultado = await db.transaction(async (tx) => {
      const existing = (await tx.query(SQL_BOOKING, [id])).rows[0];
      if (!existing) throw new AppError('NOT_FOUND', 'Agendamento não encontrado.', 404);

      if (existing.status === newStatus) {
        return { booking: existing, changed: false };
      }

      await tx.query(`UPDATE bookings SET status = $1, updated_at = now() WHERE id = $2`, [newStatus, id]);
      await tx.query(SQL_INSERT_HISTORY, [id, existing.status, newStatus, ctx.actorUserId || null, ctx.actorLabel || null, ctx.note || null]);

      if (newStatus === 'concluido' && existing.client_id) {
        await tx.query('UPDATE clients SET last_visit = $1, updated_at = now() WHERE id = $2', [existing.date, existing.client_id]);
      }

      const atualizado = (await tx.query(SQL_BOOKING, [id])).rows[0];
      return { booking: atualizado, changed: true };
    });

    recordAudit({
      requestId: ctx.requestId, actorUserId: ctx.actorUserId, actorLabel: ctx.actorLabel,
      action: 'appointment.status_changed', resourceType: 'booking', resourceId: id,
      result: 'success', ip: ctx.ip, metadata: { to: newStatus, changed: resultado.changed },
    });
    return resultado.booking;
  } catch (err) {
    recordAudit({
      requestId: ctx.requestId, actorUserId: ctx.actorUserId, actorLabel: ctx.actorLabel,
      action: 'appointment.status_change_failed', resourceType: 'booking', resourceId: id,
      result: 'failure', ip: ctx.ip, metadata: { code: err.code || 'UNKNOWN' },
    });
    if (!err.isAppError) {
      logger.error({ requestId: ctx.requestId, err: { message: err.message } }, 'Falha inesperada ao alterar status');
    }
    throw err;
  }
}

async function deleteBooking(id, ctx) {
  const result = await db.query('DELETE FROM bookings WHERE id = $1', [id]);
  if (result.rowCount === 0) throw new AppError('NOT_FOUND', 'Agendamento não encontrado.', 404);
  recordAudit({ requestId: ctx.requestId, actorUserId: ctx.actorUserId, actorLabel: ctx.actorLabel, action: 'appointment.deleted', resourceType: 'booking', resourceId: id, result: 'success', ip: ctx.ip });
}

module.exports = {
  createBooking,
  buildDaySlots,
  createInternalBooking,
  updateInternalBooking,
  deleteBooking,
  changeBookingStatus,
  getBookingHistory,
};
