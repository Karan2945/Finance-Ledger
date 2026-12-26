import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import apiRouter from './src/server/routes.mjs';
import { resolveSessionUser } from './src/lib/auth/supabase.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:', 'https://qzojspcbmdyhwdexffbz.supabase.co'],
        connectSrc: ["'self'"],
        fontSrc: ["'self'", 'data:'],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: process.env.VERCEL ? [] : null,
      },
    },
    crossOriginEmbedderPolicy: false,
  })
);

app.use(cookieParser());
app.use(express.json({ limit: '4.2mb' }));

// API routes
app.use('/api', apiRouter);

// Serve static assets from separate folders
app.use('/src/css', express.static(path.join(__dirname, 'src', 'css')));
app.use('/src/js', express.static(path.join(__dirname, 'src', 'js')));
app.use('/src/html', express.static(path.join(__dirname, 'src', 'html')));
app.use('/public', express.static(path.join(__dirname, 'public')));

// Redirect root to Dashboard if signed in, otherwise to Login
app.get('/', async (req, res) => {
  try {
    const user = await resolveSessionUser(req, res);
    res.redirect(302, user ? '/src/html/index.html' : '/src/html/login.html');
  } catch {
    res.redirect(302, '/src/html/login.html');
  }
});

app.get('/index.html', (_req, res) => {
  res.redirect(302, '/');
});

app.get('/login', (_req, res) => {
  res.redirect(302, '/src/html/login.html');
});

app.get('/google987ed98aa62371cf.html', (_req, res) => {
  res.type('text/html').send('google-site-verification: google987ed98aa62371cf.html');
});

// Clean route aliases
for (const page of ['expenses', 'subscriptions', 'goals', 'analytics', 'settings']) {
  app.get(`/${page}`, (_req, res) => {
    res.redirect(302, `/src/html/${page}.html`);
  });
}

// 404 fallback for unknown API routes
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found', code: 'NOT_FOUND' });
});

if (!process.env.VERCEL) {
  const port = Number(process.env.PORT) || 4173;
  app.listen(port, '127.0.0.1', () => {
    console.log(`LedgerFlow running at http://127.0.0.1:${port}/`);
  });
}

export default app;
