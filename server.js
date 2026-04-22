const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const path = require('path');
const { initDb, query } = require('./db');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

// ── Security headers ──────────────────────────────────────────────────────────
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', 'https://fonts.gstatic.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com'],
      imgSrc: ["'self'", 'data:'],
      connectSrc: ["'self'"],
    },
  },
  crossOriginEmbedderPolicy: false,
}));

// ── Trust proxy (for correct IP behind load balancer) ─────────────────────────
if (process.env.NODE_ENV === 'production') {
  app.set('trust proxy', 1);
}

// ── Basic middleware ──────────────────────────────────────────────────────────
app.use(express.json({ limit: '10kb' }));
app.use(cookieParser());
app.use(express.urlencoded({ extended: true, limit: '10kb' }));

// ── CSRF Protection (for /redeem) ─────────────────────────────────────────────
const csrfProtection = (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
    if (req.get('X-Requested-With') !== 'XMLHttpRequest') {
      return res.status(403).json({ error: 'Invalid request' });
    }
    const origin = req.get('Origin');
    const referer = req.get('Referer');
    const allowed = process.env.BASE_URL;
    if (allowed) {
      if (origin && origin !== allowed) return res.status(403).json({ error: 'CSRF protection: invalid origin' });
      if (referer && !referer.startsWith(allowed)) return res.status(403).json({ error: 'CSRF protection: invalid referer' });
    }
  }
  next();
};

// ── Rate Limiters ─────────────────────────────────────────────────────────────
const windowMs = parseInt(process.env.RATE_LIMIT_WINDOW_MS) || 60000;

const scanLimiter = rateLimit({
  windowMs,
  max: parseInt(process.env.RATE_LIMIT_MAX_SCAN) || 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many scans. Please wait a moment.' },
  keyGenerator: (req) => req.ip,
});

const redeemLimiter = rateLimit({
  windowMs,
  max: parseInt(process.env.RATE_LIMIT_MAX_REDEEM) || 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many redemption attempts. Please wait.' },
  keyGenerator: (req) => req.ip,
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many auth attempts. Please wait 15 minutes.' },
  skipSuccessfulRequests: true,
});

// ── Legacy Redirects ──────────────────────────────────────────────────────────
app.get('/owner.html', (req, res) => res.redirect('/dashboard.html'));
app.get('/login.html', (req, res) => res.redirect('/'));
app.get('/staff.html', (req, res) => res.redirect('/redeem.html'));

// ── Static Files ──────────────────────────────────────────────────────────────
app.use(express.static(path.join(__dirname, 'public')));

// ── Routes ────────────────────────────────────────────────────────────────────
app.use('/auth', authLimiter, require('./routes/auth'));
app.use('/campaigns', require('./routes/campaigns'));
app.use('/analytics', require('./routes/analytics'));
app.use('/r', scanLimiter, require('./routes/redemption').scanRouter);
app.use('/redeem', redeemLimiter, csrfProtection, require('./routes/redemption').redeemRouter);
app.use('/qr', require('./routes/qr'));

// ── 404 Handler ───────────────────────────────────────────────────────────────
app.use((req, res) => {
  if (req.accepts('html')) {
    return res.status(404).sendFile(path.join(__dirname, 'public', '404.html'));
  }
  res.status(404).json({ error: 'Not found' });
});

// ── Global error handler ──────────────────────────────────────────────────────
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Internal server error' });
});

// ── Background Cleanup ────────────────────────────────────────────────────────
const cleanupRedemptions = async () => {
  const sevenDaysAgo = Math.floor(Date.now() / 1000) - 7 * 24 * 60 * 60;
  try {
    const result = await query(
      'DELETE FROM redemptions WHERE redeemed_at IS NULL AND expires_at < $1',
      [sevenDaysAgo]
    );
    if (result.rowCount > 0) {
      console.log(`Cleanup: removed ${result.rowCount} expired unredeemed codes`);
    }
  } catch (err) {
    console.error('Cleanup job failed:', err);
  }
};

// ── Start logic ──────────────────────────────────────────────────────────────
const isServerless = !!process.env.NETLIFY;

const setup = async () => {
    try {
        await initDb();
        if (!isServerless) {
            await cleanupRedemptions();
            setInterval(cleanupRedemptions, 3_600_000);
        }
    } catch (err) {
        console.error('Initialization failed:', err);
    }
};

if (require.main === module) {
    setup().then(() => {
        const PORT = process.env.PORT || 3000;
        app.listen(PORT, () => {
             console.log(`Aura Server Running: http://localhost:${PORT}`);
        });
    });
} else {
    // On Netlify, we still need to ensure DB is ready, but we don't call app.listen()
    // The query logic in routes will trigger eventually or we call it once
    setup(); 
}

module.exports = app;
