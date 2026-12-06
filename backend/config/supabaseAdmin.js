import './loadEnv.js';
import { createClient } from '@supabase/supabase-js';
import crypto from 'node:crypto';

function cleanEnvValue(val) {
  if (!val) return '';
  let s = String(val).trim();
  if (
    (s.startsWith('"') && s.endsWith('"')) ||
    (s.startsWith("'") && s.endsWith("'"))
  ) {
    s = s.slice(1, -1).trim();
  }
  return s;
}

function normalizeSupabaseUrl(rawUrl, projectId) {
  let url = cleanEnvValue(rawUrl).replace(/\/+$/, '');
  const cleanId = cleanEnvValue(projectId);
  if (!url && cleanId) {
    url = `https://${cleanId}.supabase.co`;
  }
  if (!url) return '';
  if (!/^https?:\/\//i.test(url)) {
    url = `https://${url}`;
  }
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return '';
  }
}

const DEFAULT_PUBLIC_SUPABASE_PROJECT_ID = 'jplesplzrcqbvrlkgdfu';
const DEFAULT_PUBLIC_SUPABASE_URL = 'https://jplesplzrcqbvrlkgdfu.supabase.co';
const DEFAULT_PUBLIC_SUPABASE_ANON_KEY = 'sb_publishable_fk4CMs43kAYTwFam2t2mrQ_IGPm87DV';

const SUPABASE_PROJECT_ID =
  cleanEnvValue(
    process.env.SUPABASE_PROJECT_ID ||
      process.env.NEXT_PUBLIC_SUPABASE_PROJECT_ID ||
      process.env.VITE_SUPABASE_PROJECT_ID
  ) || DEFAULT_PUBLIC_SUPABASE_PROJECT_ID;

export const SUPABASE_URL =
  normalizeSupabaseUrl(
    process.env.SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL ||
      process.env.VITE_SUPABASE_URL ||
      process.env.PUBLIC_SUPABASE_URL ||
      process.env.SUPABASE_PROJECT_URL,
    SUPABASE_PROJECT_ID
  ) || DEFAULT_PUBLIC_SUPABASE_URL;

export const SUPABASE_ANON_KEY =
  cleanEnvValue(
    process.env.SUPABASE_ANON_KEY ||
      process.env.SUPABASE_PUBLISHABLE_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
      process.env.SUPABASE_PUBLIC_KEY ||
      process.env.SUPABASE_KEY
  ) || DEFAULT_PUBLIC_SUPABASE_ANON_KEY;

const SUPABASE_SERVICE_ROLE_KEY = cleanEnvValue(
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY
);

export const STORAGE_BUCKET = cleanEnvValue(process.env.SUPABASE_STORAGE_BUCKET) || 'society-uploads';

// Server secret for HMAC OTP hashing (read from env or generate per-process cryptographic fallback)
export const SERVER_SECRET =
  cleanEnvValue(process.env.SESSION_SECRET) || crypto.randomBytes(32).toString('hex');

export function isSupabaseConfigured() {
  return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
}

export function hasServiceRole() {
  return Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY);
}

export function getMissingSupabaseVars() {
  const missing = [];
  if (!SUPABASE_URL) missing.push('SUPABASE_URL');
  if (!SUPABASE_ANON_KEY) missing.push('SUPABASE_ANON_KEY');
  return missing;
}

export function getSupabaseConfigErrorMessage() {
  const missing = getMissingSupabaseVars();
  if (missing.length === 0) return '';
  return `Supabase is not configured (missing ${missing.join(', ')}). Add them to your local .env or .env.local file and restart the server.`;
}

export const supabaseAdmin = hasServiceRole()
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
  : null;

export const supabasePublic = isSupabaseConfigured()
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
  : null;

/**
 * Returns an isolated ephemeral anon client so auth operations (signIn, signUp,
 * refreshSession, updateUser) never mutate a shared singleton client session.
 */
export function createAnonSupabaseClient() {
  if (!isSupabaseConfigured()) {
    throw new Error(getSupabaseConfigErrorMessage());
  }
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

/**
 * Returns the service-role Supabase client when available, or a user-JWT-scoped
 * Supabase client enforcing PostgreSQL Row Level Security policies.
 */
export function getSupabaseClient(accessToken = '') {
  if (supabaseAdmin) return supabaseAdmin;
  if (!isSupabaseConfigured()) {
    throw new Error(getSupabaseConfigErrorMessage());
  }
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: accessToken ? { headers: { Authorization: `Bearer ${accessToken}` } } : {},
  });
}

export function getPublicSupabaseConfig() {
  return {
    mode: 'supabase',
    configured: isSupabaseConfigured(),
    hasServiceRole: hasServiceRole(),
    missingVars: getMissingSupabaseVars(),
    configError: getSupabaseConfigErrorMessage(),
    supabaseUrl: SUPABASE_URL,
    supabaseAnonKey: SUPABASE_ANON_KEY,
    storageBucket: STORAGE_BUCKET,
  };
}
