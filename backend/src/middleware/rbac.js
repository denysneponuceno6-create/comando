const logger = require('../utils/logger');

/**
 * Controle de acesso por função (RBAC), aplicado no backend.
 * Uso: router.delete('/appointments/:id', requireAuth, requireRole('admin'), handler)
 *
 * IMPORTANTE: esta checagem é a proteção real. Esconder botões no
 * frontend é apenas cosmético — qualquer requisição direta à API
 * passa por aqui e é bloqueada se o papel não tiver permissão,
 * independente de como a requisição foi construída.
 */
function requireRole(...allowedRoles) {
  return function (req, res, next) {
    const role = req.user && req.user.role;
    if (!role || !allowedRoles.includes(role)) {
      logger.warn({
        requestId: req.id,
        action: 'authorization.denied',
        userId: req.user && req.user.id,
        userRole: role,
        requiredRoles: allowedRoles,
        route: req.originalUrl,
        ip: req.ip,
      }, 'Tentativa de acesso sem permissão suficiente');
      return res.status(403).json({
        success: false,
        error: { code: 'FORBIDDEN', message: 'Você não tem permissão para executar esta ação.', requestId: req.id },
      });
    }
    next();
  };
}

module.exports = { requireRole };
