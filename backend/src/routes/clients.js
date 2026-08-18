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

// Toda a rota de clientes é interna — exige colaborador ou admin autenticado.
router.use(requireAuth, requireRole('admin', 'colaborador', 'vendedor'));

router.get('/', async (req, res, next) => {
  try {
    const rows = await db.all('SELECT * FROM clients ORDER BY name');
    res.json({ success: true, clients: rows });
  } catch (err) {
    next(err);
  }
});

const clientSchema = z.object({
  name: z.string().trim().min(2).max(150),
  phone: z.string().trim().min(8).max(30),
  vehicle: z.string().trim().max(120).optional().default(''),
  plate: z.string().trim().max(20).optional(),
  notes: z.string().trim().max(500).optional(),
});

router.post('/', verifyCsrf, writeLimiter, validate(clientSchema), async (req, res, next) => {
  try {
    const id = 'C-' + crypto.randomBytes(3).toString('hex').toUpperCase();
    const v = req.validated;
    const criado = await db.one(
      'INSERT INTO clients (id, name, phone, vehicle, plate, notes) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *',
      [id, v.name, v.phone, v.vehicle || '', v.plate || null, v.notes || null]
    );
    recordAudit({
      requestId: req.id, actorUserId: req.user.id, actorLabel: req.user.name || req.user.username,
      action: 'client.created', resourceType: 'client', resourceId: id, result: 'success', ip: req.ip,
    });
    res.status(201).json({ success: true, client: criado });
  } catch (err) {
    next(err);
  }
});

router.put('/:id', verifyCsrf, writeLimiter, validate(clientSchema), async (req, res, next) => {
  try {
    const existing = await db.one('SELECT * FROM clients WHERE id = $1', [req.params.id]);
    if (!existing) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Cliente não encontrado.', requestId: req.id } });
    }
    const v = req.validated;
    const atualizado = await db.one(
      `UPDATE clients SET name=$1, phone=$2, vehicle=$3, plate=$4, notes=$5, updated_at=now() WHERE id=$6 RETURNING *`,
      [v.name, v.phone, v.vehicle || '', v.plate || null, v.notes || null, req.params.id]
    );
    recordAudit({
      requestId: req.id, actorUserId: req.user.id, actorLabel: req.user.name || req.user.username,
      action: 'client.updated', resourceType: 'client', resourceId: req.params.id, result: 'success', ip: req.ip,
    });
    res.json({ success: true, client: atualizado });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', verifyCsrf, writeLimiter, requireRole('admin'), async (req, res, next) => {
  try {
    const result = await db.query('DELETE FROM clients WHERE id = $1', [req.params.id]);
    if (result.rowCount === 0) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Cliente não encontrado.', requestId: req.id } });
    }
    recordAudit({
      requestId: req.id, actorUserId: req.user.id, actorLabel: req.user.name || req.user.username,
      action: 'client.deleted', resourceType: 'client', resourceId: req.params.id, result: 'success', ip: req.ip,
    });
    res.json({ success: true });
  } catch (err) {
    // Cliente com agendamentos vinculados (FK) — mensagem clara em vez de erro 500 genérico,
    // no mesmo padrão já usado em services.js.
    // 23503 = foreign_key_violation no PostgreSQL (equivalente ao antigo
    // SQLITE_CONSTRAINT_FOREIGNKEY). Sem esta tradução, excluir um cliente
    // com agendamentos vinculados voltaria a produzir um 500 genérico.
    if (err && err.code === '23503') {
      return res.status(409).json({ success: false, error: { code: 'CLIENT_IN_USE', message: 'Este cliente possui agendamentos vinculados e não pode ser removido.', requestId: req.id } });
    }
    next(err);
  }
});

module.exports = router;
