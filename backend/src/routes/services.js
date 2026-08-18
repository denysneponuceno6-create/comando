const express = require('express');
const crypto = require('crypto');
const { z } = require('zod');
const db = require('../db');
const { validate } = require('../middleware/validate');
const { requireAuth } = require('../middleware/auth');
const { requireRole } = require('../middleware/rbac');
const { verifyCsrf } = require('../middleware/csrf');
const { writeLimiter } = require('../middleware/rateLimit');
const { recordAudit } = require('../services/auditService');

const router = express.Router();

/** Público: só serviços ativos, campos mínimos (usado pelo agendamento público). */
router.get('/', async (req, res, next) => {
  try {
    const rows = await db.all('SELECT id, name, description, category, duration, icon FROM services WHERE active = true ORDER BY sort_order');
    res.json({ success: true, services: rows });
  } catch (err) {
    next(err);
  }
});

/** Interno: catálogo completo (inclusive inativos), para gestão do catálogo. */
router.get('/all', requireAuth, requireRole('admin', 'colaborador', 'vendedor'), async (req, res, next) => {
  try {
    const rows = await db.all('SELECT * FROM services ORDER BY name');
    res.json({ success: true, services: rows.map((r) => ({ ...r, active: !!r.active })) });
  } catch (err) {
    next(err);
  }
});

const serviceSchema = z.object({
  name: z.string().trim().min(2).max(100),
  category: z.string().trim().min(2).max(60),
  duration: z.coerce.number().int().min(5).max(480),
  active: z.boolean().default(true),
  description: z.string().trim().max(300).optional().default(''),
});

router.post('/', requireAuth, requireRole('admin'), verifyCsrf, writeLimiter, validate(serviceSchema), async (req, res, next) => {
  try {
    const v = req.validated;
    const id = v.name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || crypto.randomBytes(3).toString('hex');
    const exists = await db.one('SELECT id FROM services WHERE id = $1', [id]);
    const finalId = exists ? `${id}-${crypto.randomBytes(2).toString('hex')}` : id;
    const maxOrder = (await db.one('SELECT COALESCE(MAX(sort_order), 0) AS m FROM services')).m;
    // `active` é BOOLEAN no PostgreSQL (era 0/1 no SQLite).
    const criado = await db.one(
      'INSERT INTO services (id, name, description, category, duration, active, sort_order) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *',
      [finalId, v.name, v.description, v.category, v.duration, v.active, maxOrder + 1]
    );
    recordAudit({
      requestId: req.id, actorUserId: req.user.id, actorLabel: req.user.name || req.user.username,
      action: 'service.created', resourceType: 'service', resourceId: finalId, result: 'success', ip: req.ip,
    });
    res.status(201).json({ success: true, service: criado });
  } catch (err) {
    next(err);
  }
});

router.put('/:id', requireAuth, requireRole('admin'), verifyCsrf, writeLimiter, validate(serviceSchema), async (req, res, next) => {
  try {
    const existing = await db.one('SELECT * FROM services WHERE id = $1', [req.params.id]);
    if (!existing) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Serviço não encontrado.', requestId: req.id } });
    }
    const v = req.validated;
    const atualizado = await db.one(
      'UPDATE services SET name=$1, description=$2, category=$3, duration=$4, active=$5 WHERE id=$6 RETURNING *',
      [v.name, v.description, v.category, v.duration, v.active, req.params.id]
    );
    recordAudit({
      requestId: req.id, actorUserId: req.user.id, actorLabel: req.user.name || req.user.username,
      action: 'service.updated', resourceType: 'service', resourceId: req.params.id, result: 'success', ip: req.ip,
    });
    res.json({ success: true, service: atualizado });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', requireAuth, requireRole('admin'), verifyCsrf, writeLimiter, async (req, res, next) => {
  try {
    const result = await db.query('DELETE FROM services WHERE id = $1', [req.params.id]);
    if (result.rowCount === 0) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Serviço não encontrado.', requestId: req.id } });
    }
    recordAudit({
      requestId: req.id, actorUserId: req.user.id, actorLabel: req.user.name || req.user.username,
      action: 'service.deleted', resourceType: 'service', resourceId: req.params.id, result: 'success', ip: req.ip,
    });
    res.json({ success: true });
  } catch (err) {
    // Serviço referenciado por agendamentos existentes (FK) — orienta o usuário em vez de estourar 500.
    // 23503 = foreign_key_violation no PostgreSQL.
    if (err && err.code === '23503') {
      return res.status(409).json({ success: false, error: { code: 'SERVICE_IN_USE', message: 'Este serviço possui agendamentos vinculados e não pode ser removido. Desative-o em vez disso.', requestId: req.id } });
    }
    next(err);
  }
});

module.exports = router;
