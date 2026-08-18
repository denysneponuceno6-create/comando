const crypto = require('crypto');

/**
 * Gera um requestId único por requisição e o expõe:
 *  - em req.id (para uso interno / logs)
 *  - no header de resposta X-Request-Id (para suporte ao cliente
 *    relatar problemas e o time técnico correlacionar rapidamente)
 */
module.exports = function requestId(req, res, next) {
  const incoming = req.headers['x-request-id'];
  req.id = typeof incoming === 'string' && incoming.length <= 100 ? incoming : crypto.randomUUID();
  res.setHeader('X-Request-Id', req.id);
  next();
};
