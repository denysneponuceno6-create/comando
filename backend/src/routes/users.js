const express = require('express');
const argon2 = require('argon2');
const { z } = require('zod');
const db = require('../db');
const { validate } = require('../middleware/validate');
const { requireAuth } = require('../middleware/auth');
const { requireRole } = require('../middleware/rbac');
const { verifyCsrf } = require('../middleware/csrf');
const { writeLimiter } = require('../middleware/rateLimit');
const { hashPassword } = require('../services/authService');
const { recordAudit } = require('../services/auditService');

const router = express.Router();

/**
 * Valida que o :id da rota é realmente um inteiro.
 *
 * No SQLite, `WHERE id = 'abc'` simplesmente não retornava nada. No
 * PostgreSQL, a coluna é INTEGER e comparar com texto inválido lança
 * "invalid input syntax for type integer" — o que viraria um 500 para
 * uma requisição que deveria ser um 404/400 limpo. Este guard mantém a
 * API previsível e evita erro interno por entrada malformada.
 */
function idNumerico(req, res, next) {
  if (!/^\d+$/.test(String(req.params.id))) {
    return res.status(400).json({ success: false, error: { code: 'INVALID_ID', message: 'Identificador inválido.', requestId: req.id } });
  }
  next();
}

/**
 * Troca da própria senha — qualquer usuário autenticado pode trocar a
 * própria senha, mas precisa confirmar a senha atual (evita que uma
 * sessão sequestrada troque a senha sem saber a original).
 * Fica ANTES do `router.use(requireRole('admin'))` abaixo pois deve
 * valer para todos os papéis, não só admin.
 */
const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(8).max(200),
});

router.put('/me/password', requireAuth, verifyCsrf, writeLimiter, validate(changePasswordSchema), async (req, res, next) => {
  try {
    const row = await db.one('SELECT * FROM users WHERE id = $1', [req.user.id]);
    const valid = await argon2.verify(row.password_hash, req.validated.currentPassword);
    if (!valid) {
      return res.status(401).json({ success: false, error: { code: 'INVALID_CURRENT_PASSWORD', message: 'Senha atual incorreta.', requestId: req.id } });
    }
    const newHash = await hashPassword(req.validated.newPassword);
    await db.query('UPDATE users SET password_hash = $1, updated_at = now() WHERE id = $2', [newHash, req.user.id]);
    recordAudit({ requestId: req.id, actorUserId: req.user.id, actorLabel: req.user.name || req.user.username, action: 'user.password_changed', result: 'success', ip: req.ip });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

/**
 * Atualiza o próprio nome (perfil). Qualquer usuário autenticado pode
 * alterar seus próprios dados de exibição — e-mail/papel não podem ser
 * trocados por aqui (isso é responsabilidade do admin em /:id).
 */
const updateMeSchema = z.object({ name: z.string().trim().min(2).max(120) });

router.put('/me', requireAuth, verifyCsrf, writeLimiter, validate(updateMeSchema), async (req, res, next) => {
  try {
    await db.query('UPDATE users SET name = $1, updated_at = now() WHERE id = $2', [req.validated.name, req.user.id]);
    recordAudit({ requestId: req.id, actorUserId: req.user.id, actorLabel: req.user.name || req.user.username, action: 'user.profile_updated', result: 'success', ip: req.ip });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

/**
 * Diretório de colaboradores — qualquer usuário autenticado pode
 * listar (necessário para preencher seletores de "responsável" em
 * agendamentos, por exemplo). Nunca inclui password_hash.
 */
router.get('/', requireAuth, async (req, res, next) => {
  try {
    const rows = await db.all('SELECT id, username, email, name, role, active, last_login_at, created_at FROM users ORDER BY name');
    res.json({ success: true, users: rows });
  } catch (err) {
    next(err);
  }
});

// Todas as rotas ABAIXO desta linha exigem papel admin.
router.use(requireAuth, requireRole('admin'));

const createSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(150),
  password: z.string().min(8).max(200),
  // O papel vem de uma allowlist fixa — o cliente nunca pode enviar
  // um valor arbitrário que vire, por exemplo, um papel inexistente
  // com privilégios não previstos.
  role: z.enum(['admin', 'colaborador', 'vendedor']),
});

router.post('/', verifyCsrf, writeLimiter, validate(createSchema), async (req, res, next) => {
  try {
    const { name, email, password, role } = req.validated;
    const exists = await db.one('SELECT id FROM users WHERE username = $1', [email]);
    if (exists) {
      return res.status(409).json({ success: false, error: { code: 'EMAIL_TAKEN', message: 'Já existe um colaborador com este e-mail.', requestId: req.id } });
    }
    const passwordHash = await hashPassword(password);
    // RETURNING id substitui o lastInsertRowid do SQLite.
    const created = await db.one(
      'INSERT INTO users (username, email, name, password_hash, role) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [email, email, name, passwordHash, role]
    );
    recordAudit({
      requestId: req.id, actorUserId: req.user.id, actorLabel: req.user.name || req.user.username,
      action: 'user.created', resourceType: 'user', resourceId: String(created.id), result: 'success', ip: req.ip,
      metadata: { newEmail: email, role },
    });
    res.status(201).json({ success: true, userId: created.id });
  } catch (err) {
    next(err);
  }
});

const updateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(150),
  role: z.enum(['admin', 'colaborador', 'vendedor']),
  password: z.string().min(8).max(200).optional(), // opcional: só define uma nova senha se enviado
});

router.put('/:id', idNumerico, verifyCsrf, writeLimiter, validate(updateSchema), async (req, res, next) => {
  try {
    const existing = await db.one('SELECT * FROM users WHERE id = $1', [req.params.id]);
    if (!existing) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Colaborador não encontrado.', requestId: req.id } });
    }
    if (Number(req.params.id) === req.user.id && req.validated.role !== 'admin') {
      return res.status(400).json({ success: false, error: { code: 'SELF_ROLE_DOWNGRADE', message: 'Você não pode remover o próprio nível de administrador.', requestId: req.id } });
    }
    const roleChanged = existing.role !== req.validated.role;
    const emailOwner = await db.one('SELECT id FROM users WHERE username = $1', [req.validated.email]);
    if (emailOwner && String(emailOwner.id) !== String(req.params.id)) {
      return res.status(409).json({ success: false, error: { code: 'EMAIL_TAKEN', message: 'Já existe um colaborador com este e-mail.', requestId: req.id } });
    }
    if (req.validated.password) {
      const passwordHash = await hashPassword(req.validated.password);
      await db.query(
        'UPDATE users SET name=$1, email=$2, username=$3, role=$4, password_hash=$5, updated_at=now() WHERE id=$6',
        [req.validated.name, req.validated.email, req.validated.email, req.validated.role, passwordHash, req.params.id]
      );
    } else {
      await db.query(
        'UPDATE users SET name=$1, email=$2, username=$3, role=$4, updated_at=now() WHERE id=$5',
        [req.validated.name, req.validated.email, req.validated.email, req.validated.role, req.params.id]
      );
    }
    recordAudit({
      requestId: req.id, actorUserId: req.user.id, actorLabel: req.user.name || req.user.username,
      action: 'user.updated', resourceType: 'user', resourceId: req.params.id, result: 'success', ip: req.ip,
    });
    // Papel alterado: sessões antigas ainda têm o papel anterior em cache
    // no cookie (req.session.user). requireAuth já busca o papel atual do
    // banco a cada requisição, então isso é redundante como proteção —
    // mas encerrar a sessão força a pessoa a fazer login de novo com o
    // novo papel refletido também no frontend, evitando uma UI
    // inconsistente com o que o backend agora permite.
    if (roleChanged) {
      await req.app.locals.destroySessionsForUser(Number(req.params.id), req.sessionID);
    }
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

const updateActiveSchema = z.object({ active: z.boolean() });

router.put('/:id/active', idNumerico, verifyCsrf, writeLimiter, validate(updateActiveSchema), async (req, res, next) => {
  try {
    // Impede que um admin desative a própria conta por engano/ataque, travando o painel.
    if (Number(req.params.id) === req.user.id && req.validated.active === false) {
      return res.status(400).json({ success: false, error: { code: 'SELF_DEACTIVATION', message: 'Você não pode desativar sua própria conta.', requestId: req.id } });
    }
    // `active` agora é BOOLEAN no PostgreSQL (era 0/1 no SQLite).
    const result = await db.query('UPDATE users SET active = $1, updated_at = now() WHERE id = $2', [req.validated.active, req.params.id]);
    if (result.rowCount === 0) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Usuário não encontrado.', requestId: req.id } });
    }
    recordAudit({
      requestId: req.id, actorUserId: req.user.id, actorLabel: req.user.name || req.user.username,
      action: req.validated.active ? 'user.activated' : 'user.deactivated', resourceType: 'user', resourceId: req.params.id, result: 'success', ip: req.ip,
    });
    // Desativação precisa ser IMEDIATA: derruba qualquer sessão aberta
    // desse usuário agora, em vez de esperar requireAuth pegar isso na
    // próxima requisição dele (o que já aconteceria, mas aqui é explícito
    // e não depende do usuário fazer mais nenhuma chamada para ser barrado).
    if (!req.validated.active) {
      await req.app.locals.destroySessionsForUser(Number(req.params.id));
    }
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', idNumerico, verifyCsrf, writeLimiter, async (req, res, next) => {
  try {
    if (Number(req.params.id) === req.user.id) {
      return res.status(400).json({ success: false, error: { code: 'SELF_DELETE', message: 'Você não pode remover o próprio acesso.', requestId: req.id } });
    }
    const result = await db.query('DELETE FROM users WHERE id = $1', [req.params.id]);
    if (result.rowCount === 0) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Colaborador não encontrado.', requestId: req.id } });
    }
    recordAudit({
      requestId: req.id, actorUserId: req.user.id, actorLabel: req.user.name || req.user.username,
      action: 'user.deleted', resourceType: 'user', resourceId: req.params.id, result: 'success', ip: req.ip,
    });
    await req.app.locals.destroySessionsForUser(Number(req.params.id));
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
