const pino = require('pino');
const env = require('../config/env');

/**
 * Logger estruturado em JSON.
 * `redact` garante que, mesmo que alguém acidentalmente passe um
 * objeto com esses campos para o logger, o valor nunca é gravado.
 * Isso é uma segunda camada de defesa além do mascaramento manual
 * feito em utils/mask.js antes de logar dados de negócio.
 */
const logger = pino({
  level: env.NODE_ENV === 'production' ? 'info' : 'debug',
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      '*.password',
      '*.password_hash',
      '*.token',
      '*.secret',
      '*.session',
      '*.sessionId',
      '*.apiKey',
      '*.SESSION_SECRET',
    ],
    censor: '[REDACTED]',
  },
  formatters: {
    level(label) {
      return { level: label };
    },
  },
  timestamp: pino.stdTimeFunctions.isoTime,
});

module.exports = logger;
