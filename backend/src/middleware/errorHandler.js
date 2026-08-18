const env = require('../config/env');
const logger = require('../utils/logger');

/** Classe para erros de negócio esperados (ex: horário indisponível). */
class AppError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
    this.isAppError = true;
  }
}

/** Handler para rotas inexistentes. */
function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    error: { code: 'NOT_FOUND', message: 'Recurso não encontrado.', requestId: req.id },
  });
}

/**
 * Handler global de erros. Deve ser o ÚLTIMO middleware registrado.
 * - Nunca revela stack trace, mensagens de banco ou detalhes internos
 *   ao cliente em produção.
 * - Sempre registra o erro completo (com stack) no log estruturado,
 *   associado ao requestId, para investigação.
 */
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  // Payload maior que o limite configurado em express.json({ limit: ... }).
  // body-parser lança um erro com type 'entity.too.large' — tratamos como
  // um erro esperado de negócio (413), não uma falha interna (500), sem
  // revelar detalhes internos além do necessário.
  if (err && err.type === 'entity.too.large') {
    logger.warn({
      requestId: req.id,
      action: 'error.payload_too_large',
      route: req.originalUrl,
      method: req.method,
      ip: req.ip,
    }, 'Payload da requisição excedeu o limite permitido');

    return res.status(413).json({
      success: false,
      error: { code: 'PAYLOAD_TOO_LARGE', message: 'O conteúdo enviado é maior que o permitido.', requestId: req.id },
    });
  }

  const status = err.isAppError ? err.status : 500;
  const code = err.isAppError ? err.code : 'INTERNAL_ERROR';

  logger.error({
    requestId: req.id,
    action: 'error.unhandled',
    route: req.originalUrl,
    method: req.method,
    status,
    code,
    err: env.NODE_ENV === 'production' ? { message: err.message } : { message: err.message, stack: err.stack },
  }, 'Erro no processamento da requisição');

  const publicMessage = err.isAppError
    ? err.message
    : 'Não foi possível concluir a operação. Tente novamente em instantes.';

  res.status(status).json({
    success: false,
    error: { code, message: publicMessage, requestId: req.id },
  });
}

module.exports = { AppError, notFoundHandler, errorHandler };
