const db = require('../db');
const logger = require('../utils/logger');

/**
 * Registra uma ação de negócio relevante (login, agendamento criado,
 * status alterado, configurações alteradas, etc).
 *
 * Este log é separado dos logs técnicos (pino) e tem finalidade de
 * trilha de auditoria: "quem fez o quê, quando, em qual recurso, com
 * qual resultado". Por ser gravado apenas via esta função (nunca
 * exposto para UPDATE/DELETE direto por usuários comuns na API),
 * não é trivialmente alterável a partir da aplicação cliente.
 *
 * NUNCA passar dados sensíveis em `metadata` (sem senhas, tokens,
 * telefones completos etc — use utils/mask.js antes se necessário).
 *
 * ASSÍNCRONO (PostgreSQL): a gravação é intencionalmente "fire and
 * forget" — quem chama pode dar `await`, mas NÃO é obrigatório. O motivo
 * é que uma falha ao gravar a trilha de auditoria não deve derrubar a
 * operação de negócio que o usuário acabou de fazer (o agendamento foi
 * criado com sucesso; perder o registro do log é ruim, mas desfazer o
 * agendamento por causa disso seria pior). A falha é registrada nos logs
 * técnicos para não passar despercebida.
 *
 * Pode receber um `tx` (client de transação) quando a auditoria precisa
 * fazer parte da mesma transação da operação.
 */
function recordAudit({ requestId, actorUserId = null, actorLabel = 'cliente-publico', action, resourceType = null, resourceId = null, result, ip, metadata = {}, tx = null }) {
  const sql = `
    INSERT INTO audit_log (request_id, actor_user_id, actor_label, action, resource_type, resource_id, result, ip, metadata)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
  `;
  const params = [requestId, actorUserId, actorLabel, action, resourceType, resourceId, result, ip, JSON.stringify(metadata)];

  const exec = tx ? tx.query(sql, params) : db.query(sql, params);
  return Promise.resolve(exec).catch((err) => {
    logger.error({ requestId, action: 'audit.write_failed', originalAction: action, err: { message: err.message } }, 'Falha ao gravar trilha de auditoria');
  });
}

module.exports = { recordAudit };
