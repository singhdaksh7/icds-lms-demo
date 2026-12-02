const rateLimit = require('express-rate-limit');

const WINDOW = 15 * 60 * 1000;
const base = { windowMs: WINDOW, standardHeaders: true, legacyHeaders: false };

// Forgot-password: per client IP, on top of the shared auth limiter.
const forgotPasswordLimiter = rateLimit({
  ...base,
  max: 5,
  message: { success: false, error: 'Too many attempts. Please try again later.' },
});

// Authenticated change-password: keyed by user + IP. Only FAILED attempts
// (validation errors / wrong current password -> status >= 400) count, so a
// stolen session cannot brute-force the current password, while a user who
// succeeds is never locked out by their own success.
const changePasswordLimiter = rateLimit({
  ...base,
  max: 5,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `${(req.session && req.session.userId) || 'anon'}|${req.ip}`,
  validate: { keyGeneratorIpFallback: false },
  handler: (req, res) =>
    res.status(429).render('student/security', {
      pageTitle: 'Security | ICDS',
      metaDescription: 'Change your password.',
      errors: ['Too many failed attempts. Please wait 15 minutes and try again.'],
      passwordChangedAt: null,
    }),
});

// Admin "send reset link": per admin, bounded so it can't be used to mail-bomb.
const adminResetLinkLimiter = rateLimit({
  ...base,
  max: 20,
  keyGenerator: (req) => `${(req.session && req.session.userId) || 'anon'}|${req.ip}`,
  validate: { keyGeneratorIpFallback: false },
  handler: (req, res) => {
    req.flashError('Too many reset links sent recently. Please wait a few minutes.');
    res.redirect(`/admin/students/${parseInt(req.params.id, 10) || ''}`);
  },
});

module.exports = { forgotPasswordLimiter, changePasswordLimiter, adminResetLinkLimiter };
