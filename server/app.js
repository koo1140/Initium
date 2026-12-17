const path = require('path');
const express = require('express');
const compression = require('compression');
const cookieParser = require('cookie-parser');
const { securityHeaders, enforceHttps } = require('./middleware/security');
const { attachSession } = require('./middleware/session');
const pageGuard = require('./middleware/pageGuard');
const authRoutes = require('./routes/auth');
const chatRoutes = require('./routes/chat');
const healthRoutes = require('./routes/health');

// Only this directory is ever exposed to the network. Keeping the public
// site in its own folder means the database, backend source, .env and
// node_modules are not merely blocklisted from the static handler — they are
// outside the tree it can reach at all.
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

// Session state is only needed by the API and by the pages the page guard
// inspects. Static assets (CSS, JS, images, fonts) skip the session lookup
// entirely, so a stylesheet request never touches the database.
const SESSION_PAGE = /^\/(?:chat(?:\.html|\/.*)?|login(?:\.html)?|register(?:\.html)?)\/?$/;

function needsSession(req) {
  return req.path.startsWith('/api/') || SESSION_PAGE.test(req.path);
}

function createApp() {
  const app = express();

  if (process.env.NODE_ENV === 'production') {
    app.set('trust proxy', 1);
  }

  app.disable('x-powered-by');
  app.use(enforceHttps);
  app.use(securityHeaders);
  app.use(compression());
  // Image attachments travel as base64 data URLs inside the JSON body, so the
  // limit needs room for a few images plus the message text.
  app.use(express.json({ limit: '25mb' }));
  app.use(cookieParser());
  app.use((req, res, next) => {
    if (!needsSession(req)) return next();
    return attachSession(req, res, next);
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/chat', chatRoutes);
  app.use('/api/health', healthRoutes);

  app.use(pageGuard);

  // Deep links to a specific conversation (/chat/<id>) serve the same
  // chat.html shell; the client reads the id from the URL and loads that
  // conversation. Must come before express.static since there's no file
  // at that literal path.
  app.get('/chat/:id', (req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'chat.html'));
  });

  app.use(express.static(PUBLIC_DIR, {
    extensions: ['html'],
    setHeaders(res, filePath) {
      if (filePath.endsWith('.html')) {
        // Pages are the entry point to a session-aware app; never let a
        // stale shell hide a deploy.
        res.setHeader('Cache-Control', 'no-cache');
        return;
      }
      if (/[\\/](?:scripts|styles)[\\/]/.test(filePath) || filePath.endsWith('.css')) {
        // Revalidate on every load. These files carry the UI fixes, and a
        // one-hour stale copy of chat-app.js makes the app look broken even
        // after the server has been updated. ETag/Last-Modified still make
        // the revalidation cheap (304 when unchanged).
        res.setHeader('Cache-Control', 'no-cache');
        return;
      }
      if (/[\\/]images[\\/]/.test(filePath)) {
        res.setHeader('Cache-Control', 'public, max-age=86400');
      }
    },
  }));

  app.use((err, req, res, next) => {
    console.error(err);
    if (err.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Request payload is too large.' });
    }
    if (err.status >= 400 && err.status < 500) {
      return res.status(err.status).json({ error: 'Invalid request.' });
    }
    res.status(500).json({ error: 'Something went wrong.' });
  });

  return app;
}

module.exports = createApp;
