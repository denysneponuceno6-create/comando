const express = require('express');
const { z } = require('zod');
const db = require('../db');
const { validate } = require('../middleware/validate');
const { requireAuth } = require('../middleware/auth');
const { requireRole } = require('../middleware/rbac');
const { verifyCsrf } = require('../middleware/csrf');
const { writeLimiter } = require('../middleware/rateLimit');
const { createBooking, buildDaySlots, createInternalBooking, updateInternalBooking, deleteBooking, changeBookingStatus, getBookingHistory } = require('../services/bookingService');
const { recordAudit } = require('../services/auditService');
const { buildForBooking, VALID_STATUSES } = require('../services/whatsappService');
const { sanitizeForLog } = require('../utils/mask');
const logger = require('../utils/logger');

const router = express.Router();

/* ---------- schemas ---------- */
// Campos explicitamente NÃO aceitos do cliente: status, createdBy, id.
// O schema abaixo é uma allowlist — qualquer campo extra enviado é
// descartado pelo Zod (comportamento padrão de .parse em modo strict off,
// reforçado aqui removendo campos não declarados via .strip(), default do zod object).
const createBookingSchema = z.object({
  serviceId: z.string().min(1).max(50),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data deve estar em formato YYYY-MM-DD'),
  time: z.string().regex(/^\d{2}:\d{2}$/, 'Horário deve estar em formato HH:MM'),
  customerName: z.string().trim().min(2).max(120),
  customerPhone: z.string().trim().min(8).max(20),
  vehicle: z.string().trim().min(2).max(120),
  plate: z.string().trim().max(20).optional(),
  note: z.string().trim().max(500).optional(),
});

const STATUS_VALUES = ['pendente', 'confirmado', 'em_atendimento', 'concluido', 'cancelado'];

const internalBookingSchema = z.object({
  clientId: z.string().min(1).max(50),
  serviceId: z.string().min(1).max(50),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  time: z.string().regex(/^\d{2}:\d{2}$/),
  responsibleId: z.coerce.number().int().positive().optional(),
  status: z.enum(STATUS_VALUES).optional().default('pendente'),
  notes: z.string().trim().max(500).optional(),
});

/* ---------- público: criar agendamento ---------- */
router.post('/', writeLimiter, validate(createBookingSchema), async (req, res, next) => {
  try {
    const booking = await createBooking(req.validated, {
      requestId: req.id,
      actorLabel: 'cliente-publico',
      actorUserId: null,
      ip: req.ip,
    });
    logger.info({ requestId: req.id, action: 'appointment.created', resourceId: booking.id, data: sanitizeForLog(req.validated) }, 'Agendamento criado');
    res.status(201).json({ success: true, booking });
  } catch (err) {
    next(err);
  }
});

/* ---------- público: horários disponíveis de uma data ---------- */
router.get('/availability', async (req, res, next) => {
  try {
    const date = String(req.query.date || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ success: false, error: { code: 'INVALID_DATE', message: 'Data inválida.', requestId: req.id } });
    }
    const settings = await db.one('SELECT * FROM settings WHERE id = 1');
    const all = buildDaySlots(settings);
    const booked = await db.all(`SELECT "time", COUNT(*)::int as n FROM bookings WHERE "date" = $1 AND status != 'cancelado' GROUP BY "time"`, [date]);
    const bookedMap = Object.fromEntries(booked.map((b) => [b.time, b.n]));
    const slots = all.map((time) => ({ time, available: (bookedMap[time] || 0) < settings.max_per_slot }));
    res.json({ success: true, slots });
  } catch (err) {
    next(err);
  }
});

/* ---------- público: status de cada dia de um mês (para o calendário) ---------- */
router.get('/month-status', async (req, res, next) => {
  try {
    const year = Number(req.query.year);
    const month = Number(req.query.month); // 1-12
    if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
      return res.status(400).json({ success: false, error: { code: 'INVALID_MONTH', message: 'Ano/mês inválidos.', requestId: req.id } });
    }
    const settings = await db.one('SELECT * FROM settings WHERE id = 1');
    const openDays = JSON.parse(settings.open_days);
    const closedDates = JSON.parse(settings.closed_dates);
    const allSlots = buildDaySlots(settings);
    const capacity = allSlots.length * settings.max_per_slot;

    const daysInMonth = new Date(year, month, 0).getDate();
    const today = new Date(); today.setHours(0, 0, 0, 0);

    const bookedCounts = await db.all(`
      SELECT "date", COUNT(*)::int as n FROM bookings
      WHERE "date" >= $1 AND "date" <= $2 AND status != 'cancelado'
      GROUP BY "date"
    `, [
      `${year}-${String(month).padStart(2, '0')}-01`,
      `${year}-${String(month).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`,
    ]);
    const bookedMap = Object.fromEntries(bookedCounts.map((b) => [b.date, b.n]));

    const days = {};
    for (let d = 1; d <= daysInMonth; d++) {
      const dateObj = new Date(year, month - 1, d);
      const iso = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      let status;
      if (dateObj < today) status = 'past';
      else if (!openDays.includes(dateObj.getDay()) || closedDates.includes(iso)) status = 'closed';
      else if ((bookedMap[iso] || 0) >= capacity) status = 'full';
      else status = 'available';
      days[iso] = status;
    }
    res.json({ success: true, days });
  } catch (err) {
    next(err);
  }
});

/* ---------- interno: listar todos (dados completos) ---------- */
router.get('/', requireAuth, requireRole('admin', 'colaborador', 'vendedor'), async (req, res, next) => {
  try {
    const rows = await db.all('SELECT * FROM bookings ORDER BY "date" DESC, "time" DESC');
    res.json({ success: true, bookings: rows });
  } catch (err) {
    next(err);
  }
});

/* ---------- interno: exportar agendamentos em CSV (relatórios) ----------
 * Restrito a admin (mesma área de "Relatórios" no frontend, já protegida).
 * Aceita filtros opcionais ?from=YYYY-MM-DD&to=YYYY-MM-DD via querystring —
 * validados antes de qualquer uso, nunca concatenados na query SQL.
 *
 * Proteção contra "CSV injection" (fórmulas maliciosas que planilhas como
 * Excel/Sheets podem executar ao abrir o arquivo, ex.: um campo de
 * observação começando com "=cmd|...!A0"): qualquer célula cujo valor
 * comece com =, +, -, @, tab ou CR é prefixada com um apóstrofo, que faz
 * a planilha tratar o conteúdo como texto puro em vez de fórmula.
 */
const csvExportFiltersSchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

function csvCell(value) {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  s = s.replace(/"/g, '""');
  return `"${s}"`;
}

router.get('/export', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const parsed = csvExportFiltersSchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Filtros de data inválidos.', requestId: req.id } });
    }
    const { from, to } = parsed.data;

    // Filtros continuam parametrizados ($1, $2) — nunca concatenados.
    let sql = 'SELECT * FROM bookings';
    const params = [];
    if (from && to) { sql += ' WHERE "date" >= $1 AND "date" <= $2'; params.push(from, to); }
    else if (from) { sql += ' WHERE "date" >= $1'; params.push(from); }
    else if (to) { sql += ' WHERE "date" <= $1'; params.push(to); }
    sql += ' ORDER BY "date" DESC, "time" DESC';

    const rows = await db.all(sql, params);

    const header = ['Código', 'Data', 'Horário', 'Cliente', 'Telefone', 'Veículo', 'Placa', 'Serviço', 'Status', 'Observação', 'Criado em'];
    const lines = [header.map(csvCell).join(',')];
    for (const r of rows) {
      lines.push([
        r.id, r.date, r.time, r.customer_name, r.customer_phone, r.vehicle, r.plate || '',
        r.service_name, r.status, r.note || '', r.created_at,
      ].map(csvCell).join(','));
    }
    const csv = '\uFEFF' + lines.join('\r\n'); // BOM para acentuação abrir corretamente no Excel

    recordAudit({
      requestId: req.id, actorUserId: req.user.id, actorLabel: req.user.name || req.user.username,
      action: 'appointment.exported', result: 'success', ip: req.ip, metadata: { count: rows.length, from: from || null, to: to || null },
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="agendamentos-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(csv);
  } catch (err) {
    next(err);
  }
});

/* ---------- interno: criar agendamento diretamente pelo painel ---------- */
router.post('/internal', requireAuth, requireRole('admin', 'colaborador'), verifyCsrf, writeLimiter, validate(internalBookingSchema), async (req, res, next) => {
  try {
    const booking = await createInternalBooking(req.validated, {
      requestId: req.id, actorUserId: req.user.id, actorLabel: req.user.name || req.user.username, ip: req.ip,
    });
    res.status(201).json({ success: true, booking });
  } catch (err) {
    next(err);
  }
});

/* ---------- interno: editar qualquer campo do agendamento ---------- */
router.put('/:id', requireAuth, requireRole('admin', 'colaborador'), verifyCsrf, writeLimiter, validate(internalBookingSchema), async (req, res, next) => {
  try {
    const booking = await updateInternalBooking(req.params.id, req.validated, {
      requestId: req.id, actorUserId: req.user.id, actorLabel: req.user.name || req.user.username, ip: req.ip,
    });
    res.json({ success: true, booking });
  } catch (err) {
    next(err);
  }
});

/* ---------- interno: alterar SOMENTE a etapa do atendimento ----------
 * Rota dedicada para o fluxo rápido do balcão: mover o atendimento de
 * etapa sem reabrir o formulário completo. Vendedor também pode alterar
 * etapa (é quem costuma receber o cliente), mas continua sem poder
 * editar/excluir o agendamento inteiro.
 */
const changeStatusSchema = z.object({
  status: z.enum(['pendente', 'confirmado', 'em_atendimento', 'concluido', 'cancelado']),
  note: z.string().trim().max(500).optional(),
});

router.patch('/:id/status', requireAuth, requireRole('admin', 'colaborador', 'vendedor'), verifyCsrf, writeLimiter, validate(changeStatusSchema), async (req, res, next) => {
  try {
    const booking = await changeBookingStatus(req.params.id, req.validated.status, {
      requestId: req.id, actorUserId: req.user.id, actorLabel: req.user.name || req.user.username,
      ip: req.ip, note: req.validated.note || null,
    });
    res.json({ success: true, booking });
  } catch (err) {
    next(err);
  }
});

/* ---------- interno: histórico de etapas de um atendimento ---------- */
router.get('/:id/history', requireAuth, requireRole('admin', 'colaborador', 'vendedor'), async (req, res, next) => {
  try {
    const booking = await db.one('SELECT id FROM bookings WHERE id = $1', [req.params.id]);
    if (!booking) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Agendamento não encontrado.', requestId: req.id } });
    }
    res.json({ success: true, history: await getBookingHistory(req.params.id) });
  } catch (err) {
    next(err);
  }
});

/* ---------- interno: mensagem de WhatsApp pronta para um atendimento ----------
 * Devolve o texto já montado (com nome, serviço, data e horário reais) e o
 * link wa.me. O colaborador SEMPRE revisa o texto na tela antes de abrir o
 * WhatsApp — o sistema nunca envia nada sozinho nem usa API externa, então
 * nenhum dado do cliente sai daqui sem uma ação humana consciente.
 *
 * O `status` opcional permite pré-visualizar a mensagem de uma etapa antes
 * de aplicá-la (ex.: ver o texto de "confirmado" antes de confirmar).
 */
router.get('/:id/whatsapp', requireAuth, requireRole('admin', 'colaborador', 'vendedor'), async (req, res, next) => {
  try {
    const booking = await db.one('SELECT * FROM bookings WHERE id = $1', [req.params.id]);
    if (!booking) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Agendamento não encontrado.', requestId: req.id } });
    }
    const status = req.query.status;
    if (status && !VALID_STATUSES.includes(status)) {
      return res.status(400).json({ success: false, error: { code: 'INVALID_STATUS', message: 'Etapa inválida.', requestId: req.id } });
    }
    res.json({ success: true, whatsapp: await buildForBooking(booking, status) });
  } catch (err) {
    next(err);
  }
});

/* ---------- interno: excluir agendamento ---------- */
router.delete('/:id', requireAuth, requireRole('admin', 'colaborador'), verifyCsrf, writeLimiter, async (req, res, next) => {
  try {
    await deleteBooking(req.params.id, { requestId: req.id, actorUserId: req.user.id, actorLabel: req.user.name || req.user.username, ip: req.ip });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
