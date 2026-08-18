const express = require('express');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');
const { requireRole } = require('../middleware/rbac');

const router = express.Router();

// Auditoria é uma área sensível — somente admin.
router.use(requireAuth, requireRole('admin'));

/**
 * Deriva uma categoria amigável (usada pelo frontend para ícone/filtro)
 * a partir do prefixo da ação registrada em audit_log.action.
 */
function typeFromAction(action) {
  if (action.startsWith('login')) return action.includes('failed') || action.includes('blocked') ? 'seguranca' : 'login';
  if (action.startsWith('logout')) return 'login';
  if (action.startsWith('user.')) return 'usuario';
  if (action.startsWith('appointment.')) return 'agendamento';
  if (action.startsWith('client.')) return 'cliente';
  if (action.startsWith('service.')) return 'servico';
  if (action.startsWith('settings.')) return 'configuracao';
  return 'activity';
}

router.get('/', async (req, res, next) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 300, 500);
    const rows = await db.all(`
      SELECT id, actor_label, action, result, created_at
      FROM audit_log
      ORDER BY created_at DESC
      LIMIT $1
    `, [limit]);

    const logs = rows.map((r) => ({
      id: String(r.id),
      user: r.actor_label || 'desconhecido',
      action: describeAction(r.action, r.result),
      type: typeFromAction(r.action),
      at: r.created_at,
    }));

    res.json({ success: true, logs });
  } catch (err) {
    next(err);
  }
});

/** Converte o código técnico da ação em uma frase legível para a UI. */
function describeAction(action, result) {
  const failed = result === 'failure';
  const MAP = {
    'login.success': 'Efetuou login',
    'login.failed': 'Tentativa de login inválida',
    'login.blocked_lockout': 'Login bloqueado por excesso de tentativas',
    'logout': 'Efetuou logout',
    'user.created': 'Criou um colaborador',
    'user.updated': 'Editou um colaborador',
    'user.deleted': 'Removeu um colaborador',
    'user.activated': 'Reativou um colaborador',
    'user.deactivated': 'Bloqueou um colaborador',
    'user.password_changed': 'Alterou a própria senha',
    'user.profile_updated': 'Atualizou os dados do perfil',
    'client.created': 'Cadastrou um cliente',
    'client.updated': 'Atualizou um cliente',
    'client.deleted': 'Removeu um cliente',
    'appointment.created': 'Criou um agendamento',
    'appointment.updated': 'Atualizou um agendamento',
    'appointment.status_changed': 'Alterou o status de um agendamento',
    'appointment.deleted': 'Excluiu um agendamento',
    'appointment.create_failed': 'Falha ao criar agendamento',
    'appointment.exported': 'Exportou agendamentos (CSV)',
    'service.created': 'Criou um serviço',
    'service.updated': 'Editou um serviço',
    'service.deleted': 'Removeu um serviço',
    'settings.updated': 'Alterou configurações do sistema',
  };
  const base = MAP[action] || action;
  return failed ? `${base} (falhou)` : base;
}

module.exports = router;
