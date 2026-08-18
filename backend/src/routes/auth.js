const express = require('express');
const { z } = require('zod');
const { validate } = require('../middleware/validate');
const { loginLimiter } = require('../middleware/rateLimit');
const { attemptLogin } = require('../services/authService');
const { issueCsrfToken } = require('../middleware/csrf');
const { recordAudit } = require('../services/auditService');
const logger = require('../utils/logger');

const router = express.Router();

const loginSchema = z.object({
  username: z.string().min(1).max(100),
  password: z.string().min(1).max(200),
});

router.post('/login', loginLimiter, validate(loginSchema), async (req, res, next) => {
  try {
    const { username, password } = req.validated;
    const result = await attemptLogin({ username, password, ip: req.ip, requestId: req.id });
    if (!result.ok) {
      return res.status(401).json({ success: false, error: { code: 'INVALID_CREDENTIALS', message: result.error, requestId: req.id } });
    }

    // Proteção contra session fixation: regenera o ID de sessão no login.
    req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.user = result.user;
      req.session.lastActivity = Date.now();
      const csrfToken = issueCsrfToken(req, res);
      res.json({ success: true, user: result.user, csrfToken });
    });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', (req, res, next) => {
  const userId = req.session && req.session.user && req.session.user.id;
  req.session.destroy((err) => {
    if (err) return next(err);
    res.clearCookie('comando.sid');
    res.clearCookie('csrf_token');
    if (userId) {
      recordAudit({ requestId: req.id, actorUserId: userId, action: 'logout', result: 'success', ip: req.ip });
    }
    res.json({ success: true });
  });
});

router.get('/session', (req, res) => {
  if (!req.session || !req.session.user) {
    return res.status(401).json({ success: false, error: { code: 'UNAUTHENTICATED', message: 'Sem sessão ativa.', requestId: req.id } });
  }
  res.json({ success: true, user: req.session.user });
});

module.exports = router;
