import './config/loadEnv.js';
import express from 'express';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  SUPABASE_URL,
  getMissingSupabaseVars,
  getPublicSupabaseConfig,
  getSupabaseConfigErrorMessage,
  hasServiceRole,
  isSupabaseConfigured,
} from './config/supabaseAdmin.js';
import { verifyCsrf } from './middleware/authMiddleware.js';
import authRoutes from './routes/auth.js';
import visitorsRoutes from './routes/visitors.js';
import complaintsRoutes from './routes/complaints.js';
import paymentsRoutes from './routes/payments.js';
import emergencyRoutes from './routes/emergency.js';
import residentsRoutes from './routes/residents.js';
import facilitiesRoutes from './routes/facilities.js';
import parcelsRoutes from './routes/parcels.js';
import noticesRoutes from './routes/notices.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

const app = express();
const PORT = Number(process.env.PORT || 3000);

app.set('trust proxy', 1);

// Basic security headers (do not set X-Frame-Options so preview iframe works)
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));

// Block direct HTTP access to sensitive backend/database/config folders & files
app.use((req, res, next) => {
  const reqPath = req.path.toLowerCase();
  if (
    reqPath.startsWith('/backend') ||
    reqPath.startsWith('/database') ||
    reqPath.startsWith('/node_modules') ||
    reqPath.startsWith('/src') ||
    reqPath.startsWith('/.env') ||
    reqPath === '/package.json' ||
    reqPath === '/package-lock.json' ||
    reqPath === '/tsconfig.json' ||
    reqPath === '/vite.config.ts' ||
    reqPath === '/metadata.json'
  ) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  return next();
});

// Healthcheck endpoint
app.get('/api/health', (req, res) => {
  const configured = isSupabaseConfigured();
  res.status(200).json({
    status: configured ? 'ok' : 'degraded',
    mode: 'supabase',
    supabaseConfigured: configured,
    hasUrl: Boolean(SUPABASE_URL),
    hasAnonKey: !getMissingSupabaseVars().includes('SUPABASE_ANON_KEY'),
    hasServiceRole: hasServiceRole(),
    missingVars: getMissingSupabaseVars(),
    ...(configured ? {} : { message: getSupabaseConfigErrorMessage() }),
    timestamp: new Date().toISOString(),
  });
});

// Public client configuration endpoint (safe public keys only)
app.get('/api/config/public', (req, res) => {
  res.json(getPublicSupabaseConfig());
});

// Vendor libraries resolved via Node module graph
function resolveVendorPath(pkgPath, fallbackSegments) {
  try {
    return require.resolve(pkgPath);
  } catch {
    return path.join(ROOT_DIR, 'node_modules', ...fallbackSegments);
  }
}

app.get('/vendor/jsQR.js', (req, res) => {
  const target = resolveVendorPath('jsqr/dist/jsQR.js', ['jsqr', 'dist', 'jsQR.js']);
  if (!fs.existsSync(target)) {
    return res.status(404).json({ error: 'jsQR vendor bundle not found' });
  }
  return res.sendFile(target);
});
app.get('/vendor/supabase.js', (req, res) => {
  const target = resolveVendorPath('@supabase/supabase-js/dist/umd/supabase.js', [
    '@supabase',
    'supabase-js',
    'dist',
    'umd',
    'supabase.js',
  ]);
  if (!fs.existsSync(target)) {
    return res.status(404).json({ error: 'Supabase browser bundle not found' });
  }
  return res.sendFile(target);
});

// CSRF protection on mutating API routes
app.use('/api', verifyCsrf);

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/visitors', visitorsRoutes);
app.use('/api/complaints', complaintsRoutes);
app.use('/api/payments', paymentsRoutes);
app.use('/api/emergency', emergencyRoutes);
app.use('/api/residents', residentsRoutes);
app.use('/api/facilities', facilitiesRoutes);
app.use('/api/parcels', parcelsRoutes);
app.use('/api/notices', noticesRoutes);

// 404 JSON fallback for unknown API routes
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'API endpoint not found' });
});

// Static files for HTML5, CSS3, Vanilla JS, images, and public assets
app.use('/css', express.static(path.join(ROOT_DIR, 'css')));
app.use('/js', express.static(path.join(ROOT_DIR, 'js')));
app.use('/pages', express.static(path.join(ROOT_DIR, 'pages')));
app.use('/images', express.static(path.join(ROOT_DIR, 'images')));
app.use('/public', express.static(path.join(ROOT_DIR, 'public')));

app.get('/', (req, res) => {
  res.sendFile(path.join(ROOT_DIR, 'index.html'));
});
app.get('/index.html', (req, res) => {
  res.sendFile(path.join(ROOT_DIR, 'index.html'));
});
app.get('/login.html', (req, res) => {
  res.sendFile(path.join(ROOT_DIR, 'login.html'));
});
app.get('/register.html', (req, res) => {
  res.sendFile(path.join(ROOT_DIR, 'register.html'));
});

// Error handler for Multer & API errors
app.use((err, req, res, next) => {
  if (req.path.startsWith('/api')) {
    const status = err.status || (err.name === 'MulterError' ? 400 : 500);
    return res.status(status).json({ error: err.message || 'Internal server error' });
  }
  return next(err);
});

let isDirectRun = false;
try {
  if (process.argv[1]) {
    isDirectRun = fs.realpathSync(process.argv[1]) === fs.realpathSync(__filename);
  }
} catch {
  isDirectRun = false;
}

if (isDirectRun) {
  app.listen(PORT, '0.0.0.0', () => {
    const modeLabel = isSupabaseConfigured()
      ? `Supabase (${SUPABASE_URL}, serviceRole=${hasServiceRole() ? 'enabled' : 'disabled'})`
      : 'Supabase NOT configured — set SUPABASE_URL and SUPABASE_ANON_KEY';
    console.log(`SocietyConnect server listening on http://0.0.0.0:${PORT} [${modeLabel}]`);
  });
}

export default app;

