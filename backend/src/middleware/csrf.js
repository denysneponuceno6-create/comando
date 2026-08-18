const crypto = require('crypto');
const env = require('../config/env');
const logger = require('../utils/logger');

const CSRF_COOKIE = 'csrf_token';
const CSRF_HEADER = 'x-csrf-token';

/**
 * Proteção CSRF via padrão "double-submit cookie":
 *  1. Ao autenticar, geramos um token aleatório e enviamos em um
 *     cookie NÃO HttpOnly (o frontend legítimo precisa lê-lo via JS
 *     para reenviar no header) e também no corpo da resposta de login.
 *  2. Toda requisição de escrita (POST/PUT/PATCH/DELETE) autenticada
 *     por cookie de sessão deve repetir o mesmo valor no header
 *     X-CSRF-Token.
 *  3. Um atacante que force o navegador da vítima a disparar uma
 *     requisição (CSRF clássico) não consegue ler o cookie de outro
 *     domínio nem, portanto, montar o header — a requisição é rejeitada.
 *
 * Isso só é necessário para o fluxo autenticado por cookie de sessão
 * (área administrativa). Nunca proteger com CSRF um endpoint que não
 * usa cookies para autenticação.
 */
function issueCsrfToken(req, res) {
  const token = crypto.randomBytes(32).toString('hex');
  req.session.csrfToken = token;
  res.cookie(CSRF_COOKIE, token, {
    httpOnly: false,
    secure: env.COOKIE_SECURE,
    sameSite: 'strict',
    path: '/',
  });
  return token;
}

function verifyCsrf(req, res, next) {
  const safeMethods = ['GET', 'HEAD', 'OPTIONS'];
  if (safeMethods.includes(req.method)) return next();

  const sessionToken = req.session && req.session.csrfToken;
  const headerToken = req.headers[CSRF_HEADER];

  if (!sessionToken || !headerToken || sessionToken !== headerToken) {
    logger.warn({
      requestId: req.id,
      action: 'csrf.denied',
      route: req.originalUrl,
      ip: req.ip,
      userId: req.session && req.session.user && req.session.user.id,
    }, 'Token CSRF ausente ou inválido');
    return res.status(403).json({
      success: false,
      error: { code: 'CSRF_INVALID', message: 'Requisição inválida (token de segurança ausente).', requestId: req.id },
    });
  }
  next();
}

module.exports = { issueCsrfToken, verifyCsrf, CSRF_COOKIE, CSRF_HEADER };
