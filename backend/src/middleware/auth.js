const env = require('../config/env');
const db = require('../db');
const logger = require('../utils/logger');

const SQL_LIVE_USER = 'SELECT id, username, email, name, role, active FROM users WHERE id = $1';

/**
 * Exige uma sessão autenticada válida.
 * Também implementa expiração por inatividade: mesmo com o cookie
 * de sessão ainda válido no navegador, se o usuário ficou inativo
 * além do limite configurado, a sessão é invalidada aqui no backend.
 *
 * CORRIGIDO: também reconfirma, a cada requisição, que o usuário ainda
 * existe, está ativo e qual é o seu papel ATUAL no banco — em vez de
 * confiar indefinidamente na cópia de req.session.user criada no
 * momento do login. Sem isso, desativar um colaborador ou rebaixar seu
 * papel de admin não tinha efeito nenhum sobre uma sessão já aberta:
 * a pessoa continuava operando com o papel antigo até o cookie expirar
 * por conta própria (até 30 min por padrão). O custo é uma única
 * consulta indexada por PK a cada requisição autenticada — desprezível
 * indexada por chave primária no PostgreSQL, e necessária para o RBAC ser real, não só de
 * fachada.
 */
async function requireAuth(req, res, next) {
  if (!req.session || !req.session.user) {
    logger.warn({ requestId: req.id, action: 'auth.denied', route: req.originalUrl, ip: req.ip }, 'Acesso sem autenticação');
    return res.status(401).json({
      success: false,
      error: { code: 'UNAUTHENTICATED', message: 'Autenticação necessária.', requestId: req.id },
    });
  }

  const now = Date.now();
  const idleLimitMs = env.SESSION_IDLE_TIMEOUT_MINUTES * 60 * 1000;
  if (req.session.lastActivity && now - req.session.lastActivity > idleLimitMs) {
    const user = req.session.user;
    req.session.destroy(() => {});
    logger.info({ requestId: req.id, action: 'auth.session_expired', userId: user.id }, 'Sessão expirada por inatividade');
    return res.status(401).json({
      success: false,
      error: { code: 'SESSION_EXPIRED', message: 'Sua sessão expirou por inatividade. Faça login novamente.', requestId: req.id },
    });
  }

  let liveUser;
  try {
    liveUser = await db.one(SQL_LIVE_USER, [req.session.user.id]);
  } catch (err) {
    // Banco indisponível: falha de forma controlada (503) em vez de
    // deixar passar sem verificação ou derrubar o processo.
    logger.error({ requestId: req.id, action: 'auth.user_lookup_failed', err: { message: err.message } }, 'Falha ao revalidar usuário da sessão');
    return res.status(503).json({
      success: false,
      error: { code: 'SERVICE_UNAVAILABLE', message: 'Serviço temporariamente indisponível. Tente novamente.', requestId: req.id },
    });
  }

  if (!liveUser || !liveUser.active) {
    const userId = req.session.user.id;
    req.session.destroy(() => {});
    logger.warn({ requestId: req.id, action: 'auth.denied_inactive_or_deleted', userId, route: req.originalUrl, ip: req.ip }, 'Sessão pertence a usuário desativado ou removido');
    return res.status(401).json({
      success: false,
      error: { code: 'ACCOUNT_DISABLED', message: 'Sua conta foi desativada. Contate um administrador.', requestId: req.id },
    });
  }

  req.session.lastActivity = now;
  // Sempre usa o papel/dados ATUAIS do banco (não os do momento do login).
  req.user = { id: liveUser.id, username: liveUser.username, email: liveUser.email, name: liveUser.name, role: liveUser.role };
  req.session.user = req.user;
  next();
}

module.exports = { requireAuth };
