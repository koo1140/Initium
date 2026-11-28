const helmet = require('helmet');

const cspDirectives = {
  defaultSrc: ["'self'"],
  // All scripts are served from /scripts as separate files. No inline
  // script, no CDN and no eval are needed anywhere in the app.
  scriptSrc: ["'self'"],
  // Several UI surfaces set inline style attributes (table alignment,
  // composer geometry, user-selected outline colour), so style attributes
  // stay allowed; the stylesheets themselves are same-origin.
  styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
  fontSrc: ["'self'", 'https://fonts.gstatic.com'],
  // Profile-photo uploads are decoded from a temporary object URL before
  // being resized and saved. Browsers treat those URLs as the blob: origin.
  imgSrc: ["'self'", 'data:', 'blob:'],
  mediaSrc: ["'self'"],
  connectSrc: ["'self'"],
  objectSrc: ["'none'"],
  baseUri: ["'self'"],
  frameAncestors: ["'self'"],
  formAction: ["'self'"],
};

if (process.env.NODE_ENV !== 'production') {
  cspDirectives.upgradeInsecureRequests = null;
}

const securityHeaders = helmet({
  contentSecurityPolicy: { directives: cspDirectives },
  hsts: process.env.NODE_ENV === 'production',
  crossOriginEmbedderPolicy: false,
});

function enforceHttps(req, res, next) {
  if (process.env.NODE_ENV !== 'production') return next();
  if (req.secure || req.get('x-forwarded-proto') === 'https') return next();
  return res.redirect(301, 'https://' + req.get('host') + req.originalUrl);
}

module.exports = { securityHeaders, enforceHttps };
