const argon2 = require('argon2');
const db = require('../db');
const env = require('../config/env');
const logger = require('../utils/logger');
const { recordAudit } = require('./auditService');

/* Queries parametrizadas ($1, $2…) — nunca concatenar entrada do usuário.
   Notas de portabilidade SQLite -> PostgreSQL:
   - placeholders `?` viraram `$1, $2, ...`
   - `datetime('now')` virou `now()`
   - o booleano `success` agora é `boolean` de verdade (era 0/1) */
const SQL_GET_USER = 'SELECT * FROM users WHERE username = $1';
const SQL_UPDATE_LOCKOUT = 'UPDATE users SET failed_attempts = $1, locked_until = $2 WHERE id = $3';
const SQL_RESET_LOCKOUT = 'UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = now() WHERE id = $1';
const SQL_INSERT_ATTEMPT = 'INSERT INTO login_attempts (username, ip, success) VALUES ($1, $2, $3)';

const ARGON2_OPTIONS = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 };

async function hashPassword(plain) {
  return argon2.hash(plain, ARGON2_OPTIONS);
}

/**
 * Fluxo de login seguro:
 * - Busca o usuário (sem revelar se ele existe em caso de falha)
 * - Verifica bloqueio temporário por tentativas excessivas
 * - Compara a senha usando argon2.verify (tempo constante)
 * - Em falha: incrementa contador e, se exceder o limite, bloqueia
 *   temporariamente a conta
 * - Em sucesso: zera o contador
 * - Sempre registra a tentativa (login_attempts) e um evento de
 *   auditoria, sem nunca logar a senha em nenhum lugar
 */
async function attemptLogin({ username, password, ip, requestId }) {
  const genericError = { ok: false, error: 'Usuário ou senha incorretos.' };
  const user = await db.one(SQL_GET_USER, [username]);

  // Registra a tentativa. Não usamos await no caminho de falha para não
  // atrasar a resposta, mas o erro é capturado para não virar
  // unhandled rejection (que derrubaria o processo).
  const registrarTentativa = (sucesso) =>
    db.query(SQL_INSERT_ATTEMPT, [username, ip, sucesso]).catch((err) =>
      logger.error({ requestId, action: 'auth.attempt_log_failed', err: { message: err.message } }, 'Falha ao registrar tentativa de login')
    );

  if (!user || !user.active) {
    await registrarTentativa(false);
    logger.warn({ requestId, action: 'auth.login_failed', reason: 'unknown_or_inactive_user', ip }, 'Falha de login');
    recordAudit({ requestId, action: 'login.failed', actorLabel: username, result: 'failure', ip });
    return genericError;
  }

  if (user.locked_until && new Date(user.locked_until) > new Date()) {
    await registrarTentativa(false);
    logger.warn({ requestId, action: 'auth.login_blocked_lockout', userId: user.id, ip }, 'Login bloqueado por lockout');
    recordAudit({ requestId, actorUserId: user.id, actorLabel: username, action: 'login.blocked_lockout', result: 'failure', ip });
    return { ok: false, error: 'Conta temporariamente bloqueada por excesso de tentativas. Tente mais tarde.' };
  }

  let valid = false;
  try {
    valid = await argon2.verify(user.password_hash, password);
  } catch (err) {
    await registrarTentativa(false);
    logger.error({ requestId, action: 'auth.hash_verify_error', err: { message: err.message } }, 'Erro ao verificar senha');
    return genericError;
  }

  if (!valid) {
    const attempts = user.failed_attempts + 1;
    let lockedUntil = null;
    if (attempts >= env.LOGIN_MAX_ATTEMPTS) {
      lockedUntil = new Date(Date.now() + env.LOGIN_LOCKOUT_MINUTES * 60 * 1000).toISOString();
      logger.warn({ requestId, action: 'auth.account_locked', userId: user.id, ip }, 'Conta bloqueada temporariamente após múltiplas falhas');
    }
    await registrarTentativa(false);
    await db.query(SQL_UPDATE_LOCKOUT, [attempts, lockedUntil, user.id]);
    recordAudit({ requestId, actorUserId: user.id, actorLabel: username, action: 'login.failed', result: 'failure', ip, metadata: { attempts } });
    return genericError;
  }

  await registrarTentativa(true);
  await db.query(SQL_RESET_LOCKOUT, [user.id]);
  recordAudit({ requestId, actorUserId: user.id, actorLabel: username, action: 'login.success', result: 'success', ip });
  logger.info({ requestId, action: 'auth.login_success', userId: user.id }, 'Login bem-sucedido');

  return {
    ok: true,
    user: { id: user.id, username: user.username, name: user.name, email: user.email, role: user.role },
  };
}

module.exports = { hashPassword, attemptLogin };
