const express = require('express');
const { z } = require('zod');
const db = require('../db');
const { validate } = require('../middleware/validate');
const { requireAuth } = require('../middleware/auth');
const { requireRole } = require('../middleware/rbac');
const { verifyCsrf } = require('../middleware/csrf');
const { writeLimiter } = require('../middleware/rateLimit');
const { recordAudit } = require('../services/auditService');
const { getTemplates, saveTemplates, ALLOWED_VARS, DEFAULT_TEMPLATES } = require('../services/whatsappService');

const router = express.Router();

/**
 * Endpoint público: retorna somente os campos necessários para o
 * site funcionar (whatsapp, endereço, horário de exibição etc).
 * Nunca retorna dados administrativos internos.
 */
router.get('/public', async (req, res, next) => {
  try {
  const s = await db.one('SELECT whatsapp, address, phone_display, hours_display, open_days, open_time, close_time, lunch_start, lunch_end, slot_step_min, max_per_slot, closed_dates FROM settings WHERE id = 1');
  res.json({
    success: true,
    settings: {
      whatsapp: s.whatsapp,
      address: s.address,
      phoneDisplay: s.phone_display,
      hoursDisplay: s.hours_display,
      openDays: JSON.parse(s.open_days),
      openTime: s.open_time,
      closeTime: s.close_time,
      lunchStart: s.lunch_start,
      lunchEnd: s.lunch_end,
      slotStepMinutes: s.slot_step_min,
      maxPerSlot: s.max_per_slot,
      closedDates: JSON.parse(s.closed_dates),
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const s = await db.one('SELECT * FROM settings WHERE id = 1');
    res.json({ success: true, settings: s });
  } catch (err) {
    next(err);
  }
});

const updateSchema = z.object({
  whatsapp: z.string().regex(/^\d{10,15}$/, 'WhatsApp deve conter só números com DDI+DDD'),
  address: z.string().trim().max(300),
  phoneDisplay: z.string().trim().max(40),
  hoursDisplay: z.string().trim().max(100),
  openDays: z.array(z.number().int().min(0).max(6)).max(7),
  openTime: z.string().regex(/^\d{2}:\d{2}$/),
  closeTime: z.string().regex(/^\d{2}:\d{2}$/),
  lunchStart: z.string().regex(/^\d{2}:\d{2}$/),
  lunchEnd: z.string().regex(/^\d{2}:\d{2}$/),
  slotStepMinutes: z.number().int().min(5).max(240),
  maxPerSlot: z.number().int().min(1).max(50),
  closedDates: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(200),
});

router.put('/', requireAuth, requireRole('admin'), verifyCsrf, writeLimiter, validate(updateSchema), async (req, res, next) => {
  try {
    const v = req.validated;
    await db.query(`
      UPDATE settings SET whatsapp=$1, address=$2, phone_display=$3, hours_display=$4, open_days=$5, open_time=$6, close_time=$7,
        lunch_start=$8, lunch_end=$9, slot_step_min=$10, max_per_slot=$11, closed_dates=$12, updated_at=now()
      WHERE id = 1
    `, [
      v.whatsapp, v.address, v.phoneDisplay, v.hoursDisplay, JSON.stringify(v.openDays), v.openTime, v.closeTime,
      v.lunchStart, v.lunchEnd, v.slotStepMinutes, v.maxPerSlot, JSON.stringify(v.closedDates),
    ]);
    recordAudit({ requestId: req.id, actorUserId: req.user.id, actorLabel: req.user.name || req.user.username, action: 'settings.updated', result: 'success', ip: req.ip });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

/* ---------- modelos de mensagem de WhatsApp ---------- */

// Leitura: qualquer colaborador autenticado precisa dos modelos para
// montar a pré-visualização da mensagem na tela de agendamentos.
router.get('/whatsapp-templates', requireAuth, async (req, res, next) => {
  try {
    res.json({ success: true, templates: await getTemplates(), variables: ALLOWED_VARS, defaults: DEFAULT_TEMPLATES });
  } catch (err) {
    next(err);
  }
});

/**
 * Edição: somente admin. Cada modelo é limitado em tamanho e passa por
 * uma checagem de variáveis — se alguém escrever {{cpf}} ou {{endereco}},
 * a gravação é recusada. Isso mantém, na prática, o princípio de dados
 * mínimos: só é possível montar mensagens com os campos que o sistema
 * realmente coleta para o atendimento.
 */
const templatesSchema = z.object({
  templates: z.record(
    z.enum(['pendente', 'confirmado', 'em_atendimento', 'concluido', 'cancelado']),
    z.string().trim().min(1, 'A mensagem não pode ficar vazia').max(600)
  ),
});

router.put('/whatsapp-templates', requireAuth, requireRole('admin'), verifyCsrf, writeLimiter, validate(templatesSchema), async (req, res, next) => {
  try {
    const { templates } = req.validated;

    for (const [status, texto] of Object.entries(templates)) {
      const usadas = [...String(texto).matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]);
      const invalidas = usadas.filter((v) => !ALLOWED_VARS.includes(v));
      if (invalidas.length) {
        return res.status(400).json({
          success: false,
          error: {
            code: 'INVALID_TEMPLATE_VARIABLE',
            message: `Variável não permitida em "${status}": {{${invalidas[0]}}}. Disponíveis: ${ALLOWED_VARS.map((v) => `{{${v}}}`).join(', ')}.`,
            requestId: req.id,
          },
        });
      }
    }

    const saved = await saveTemplates(templates);
    recordAudit({
      requestId: req.id, actorUserId: req.user.id, actorLabel: req.user.name || req.user.username,
      action: 'settings.wa_templates_updated', result: 'success', ip: req.ip,
    });
    res.json({ success: true, templates: saved });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
