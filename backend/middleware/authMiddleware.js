import crypto from 'node:crypto';
import {
  createAnonSupabaseClient,
  getSupabaseClient,
  isSupabaseConfigured,
  supabaseAdmin,
  supabasePublic,
} from '../config/supabaseAdmin.js';
import { insertRow, selectOne, selectRows, updateRows } from '../config/db.js';

export const SESSION_COOKIE_NAME = 'sc_session';
export const REFRESH_COOKIE_NAME = 'sc_refresh';
const TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

export function parseCookies(req) {
  const header = req.headers.cookie || '';
  const cookies = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) cookies[k] = decodeURIComponent(v);
  }
  return cookies;
}

function isHttpsRequest(req) {
  const fwdHost = String(req.headers['x-forwarded-host'] || '');
  const host = String(req.headers.host || '');
  const origin = String(req.headers.origin || '');
  const referer = String(req.headers.referer || '');
  return Boolean(
    req.secure ||
      req.headers['x-forwarded-proto'] === 'https' ||
      origin.startsWith('https://') ||
      referer.startsWith('https://') ||
      host.includes('.run.app') ||
      (fwdHost && !fwdHost.startsWith('localhost') && !fwdHost.startsWith('127.0.0.1'))
  );
}

function buildCookieOptions(req, includeMaxAge = true) {
  const isHttps = isHttpsRequest(req);
  const opts = {
    httpOnly: true,
    path: '/',
  };
  if (includeMaxAge) {
    opts.maxAge = TOKEN_TTL_MS;
  }
  if (isHttps) {
    opts.secure = true;
    opts.sameSite = 'none';
    opts.partitioned = true;
  } else {
    opts.secure = false;
    opts.sameSite = 'lax';
  }
  return opts;
}

export function setSessionCookie(req, res, token) {
  res.cookie(SESSION_COOKIE_NAME, token, buildCookieOptions(req, true));
}

export function setSessionCookies(req, res, session) {
  if (!session?.access_token) return;
  const opts = buildCookieOptions(req, true);
  res.cookie(SESSION_COOKIE_NAME, session.access_token, opts);
  if (session.refresh_token) {
    res.cookie(REFRESH_COOKIE_NAME, session.refresh_token, opts);
  }
}

export function clearSessionCookie(req, res) {
  const opts = buildCookieOptions(req, false);
  res.clearCookie(SESSION_COOKIE_NAME, opts);
  res.clearCookie(REFRESH_COOKIE_NAME, opts);
}

export function verifyCsrf(req, res, next) {
  const method = req.method.toUpperCase();
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    return next();
  }
  const requestedWith = req.headers['x-requested-with'];
  if (requestedWith === 'SocietyConnect') {
    return next();
  }
  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) return next();
    } catch {
      // fall through
    }
  }
  return res.status(403).json({ error: 'Invalid request origin or missing CSRF header' });
}

export function sanitizeProfile(profile) {
  if (!profile) return null;
  const { password_hash, ...safe } = profile;
  return safe;
}

export async function ensureProfileFromAuthUser(authUser, sbClient) {
  let profile = await selectOne('profiles', { id: authUser.id }, sbClient);
  if (!profile) {
    const cleanEmail = (authUser.email || '').trim().toLowerCase();
    if (cleanEmail) {
      profile = await selectOne('profiles', { email: cleanEmail }, sbClient).catch(() => null);
    }
  }
  if (profile) {
    if (!profile.society_id) {
      const societies = await selectRows('societies', { limit: 1 }, sbClient).catch(() => []);
      const defaultSocietyId = societies[0]?.id || null;
      if (defaultSocietyId) {
        const updated = await updateRows(
          'profiles',
          { id: profile.id },
          { society_id: defaultSocietyId, updated_at: new Date().toISOString() },
          sbClient
        ).catch(() => []);
        if (updated[0]) return updated[0];
        return { ...profile, society_id: defaultSocietyId };
      }
    }
    return profile;
  }

  const cleanEmail = (authUser.email || '').trim().toLowerCase();

  const meta = authUser.user_metadata || {};
  const role = ['resident', 'guard', 'staff', 'admin'].includes(meta.role) ? meta.role : 'resident';
  let societyId = meta.society_id || null;
  if (!societyId) {
    const societies = await selectRows('societies', { limit: 1 }, sbClient).catch(() => []);
    societyId = societies[0]?.id || null;
  }

  const now = new Date().toISOString();
  const basePayload = {
    id: authUser.id,
    society_id: societyId,
    flat_id: meta.flat_id || null,
    full_name: String(meta.full_name || '').trim() || cleanEmail.split('@')[0] || 'Society Member',
    email: cleanEmail,
    phone: meta.phone || '',
    role,
    personal_qr_token:
      role === 'resident'
        ? meta.personal_qr_token || `SC-RES-${crypto.randomBytes(12).toString('hex').toUpperCase()}`
        : null,
    staff_specialty: meta.staff_specialty || '',
    avatar_url: meta.avatar_url || '',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  try {
    profile = await insertRow('profiles', basePayload, sbClient);
  } catch (err) {
    const msg = String(err?.message || '').toLowerCase();
    if (msg.includes('avatar_url')) {
      const { avatar_url, ...withoutAvatar } = basePayload;
      profile = await insertRow('profiles', withoutAvatar, sbClient).catch(async (retryErr) => {
        const existing = await selectOne('profiles', { id: authUser.id }, sbClient).catch(() => null);
        if (existing) return existing;
        throw retryErr;
      });
    } else {
      // Handle concurrent insert safely without ever creating duplicate profile records
      const existing = await selectOne('profiles', { id: authUser.id }, sbClient).catch(() => null);
      if (existing) return existing;
      throw err;
    }
  }

  if (profile.flat_id) {
    await updateRows('flats', { id: profile.flat_id }, { occupancy_status: 'Occupied' }, sbClient).catch(() => {});
  }
  return profile;
}

export async function resolveUserFromRequest(req, res = null) {
  if (!isSupabaseConfigured()) return null;

  const cookies = parseCookies(req);
  let token = cookies[SESSION_COOKIE_NAME];
  if (!token && req.headers.authorization?.startsWith('Bearer ')) {
    token = req.headers.authorization.slice(7).trim();
  }
  const refreshToken = cookies[REFRESH_COOKIE_NAME];

  if (!token && !refreshToken) return null;

  const verifier = supabaseAdmin || supabasePublic;
  let authUser = null;
  let activeToken = token;

  if (token) {
    const { data, error } = await verifier.auth.getUser(token);
    if (!error && data?.user) {
      authUser = data.user;
    }
  }

  // Refresh session automatically if access token expired and refresh token cookie exists
  if (!authUser && refreshToken && isSupabaseConfigured()) {
    const refreshClient = createAnonSupabaseClient();
    const { data: refreshed, error: refreshErr } = await refreshClient.auth.refreshSession({
      refresh_token: refreshToken,
    });
    if (!refreshErr && refreshed?.session?.access_token && refreshed?.user) {
      authUser = refreshed.user;
      activeToken = refreshed.session.access_token;
      if (res) {
        setSessionCookies(req, res, refreshed.session);
      }
    }
  }

  if (!authUser || !activeToken) return null;

  const sbClient = getSupabaseClient(activeToken);
  const profile = await ensureProfileFromAuthUser(authUser, sbClient);
  if (!profile || !profile.is_active) return null;

  req.accessToken = activeToken;
  req.supabase = sbClient;
  return sanitizeProfile(profile);
}

export async function requireAuth(req, res, next) {
  try {
    const user = await resolveUserFromRequest(req, res);
    if (!user) {
      return res.status(401).json({ error: 'Authentication required. Please sign in.' });
    }
    req.user = user;
    return next();
  } catch (err) {
    return res.status(401).json({ error: err.message || 'Authentication failed' });
  }
}

export function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Access denied for your role' });
    }
    return next();
  };
}
