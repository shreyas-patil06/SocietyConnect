import express from 'express';
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import {
  createAnonSupabaseClient,
  getSupabaseClient,
  getSupabaseConfigErrorMessage,
  hasServiceRole,
  isSupabaseConfigured,
  supabaseAdmin,
  supabasePublic,
} from '../config/supabaseAdmin.js';
import {
  insertRow,
  selectOne,
  selectRows,
  updateRows,
} from '../config/db.js';
import {
  clearSessionCookie,
  ensureProfileFromAuthUser,
  requireAuth,
  resolveUserFromRequest,
  sanitizeProfile,
  setSessionCookies,
} from '../middleware/authMiddleware.js';
import { saveUploadedFile, uploadMiddleware } from '../services/storageService.js';

const router = express.Router();

const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

function makePersonalQrToken() {
  return `SC-RES-${crypto.randomBytes(12).toString('hex').toUpperCase()}`;
}

function getAuthRedirectUrl(req) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').toLowerCase();
  if (!host) {
    const appUrl = (process.env.APP_URL || 'http://localhost:3000').trim().replace(/\/$/, '');
    return `${appUrl}/login.html`;
  }
  if (host.startsWith('localhost') || host.startsWith('127.0.0.1') || host.startsWith('0.0.0.0')) {
    return `http://${host}/login.html`;
  }
  const proto = req.headers['x-forwarded-proto'] === 'https' || req.secure ? 'https' : 'http';
  return `${proto}://${host}/login.html`;
}

function isDuplicateAuthError(err) {
  if (!err) return false;
  const code = String(err.code || '').toLowerCase();
  const msg = String(err.message || '').toLowerCase();
  return (
    code === 'user_already_exists' ||
    code === 'email_exists' ||
    err.status === 422 ||
    msg.includes('already registered') ||
    msg.includes('already exists') ||
    msg.includes('duplicate')
  );
}

async function enrichUser(profile, client = null) {
  if (!profile) return null;
  const safe = sanitizeProfile(profile);
  const society = safe.society_id ? await selectOne('societies', { id: safe.society_id }, client) : null;
  const flat = safe.flat_id ? await selectOne('flats', { id: safe.flat_id }, client) : null;
  return {
    ...safe,
    society_name: society?.name || '',
    society_upi_id: society?.upi_id || '',
    society_upi_qr_url: society?.upi_qr_url || '',
    flat_label: flat ? `${flat.wing}-${flat.flat_number}` : '',
    flat,
  };
}

async function ensureDefaultSocietyForAdmin(profile, sbClient) {
  if (!profile || profile.role !== 'admin' || profile.society_id) return profile;
  try {
    const existingSocieties = await selectRows('societies', { limit: 1 }, sbClient);
    let society = existingSocieties[0] || null;
    if (!society) {
      society = await insertRow(
        'societies',
        {
          name: 'Emerald Heights Residency',
          address: 'Sector 14, Palm Avenue',
          city: 'Pune',
          upi_id: 'emeraldheights@upi',
        },
        sbClient
      );
      const defaultFlats = [
        ['A', '101', 1, 1250],
        ['A', '102', 1, 1250],
        ['A', '201', 2, 1400],
        ['A', '202', 2, 1400],
        ['B', '101', 1, 1250],
        ['B', '102', 1, 1250],
        ['B', '201', 2, 1550],
        ['B', '202', 2, 1550],
      ];
      for (const [wing, flat_number, floor, area_sqft] of defaultFlats) {
        await insertRow(
          'flats',
          {
            society_id: society.id,
            wing,
            flat_number,
            floor,
            area_sqft,
            occupancy_status: 'Vacant',
          },
          sbClient
        ).catch(() => {});
      }
    }
    if (society?.id) {
      const updated = await updateRows(
        'profiles',
        { id: profile.id },
        { society_id: society.id, updated_at: new Date().toISOString() },
        sbClient
      ).catch(() => []);
      if (updated[0]) return updated[0];
    }
  } catch {
    // Non-fatal: continue with profile even if society seeding is restricted
  }
  return profile;
}

async function checkHasActiveAdmin() {
  if (supabaseAdmin) {
    const admins = await selectRows('profiles', { filters: { role: 'admin', is_active: true } }, supabaseAdmin);
    return admins.length > 0;
  }

  try {
    const { data, error } = await supabasePublic.rpc('has_active_admin');
    if (!error && typeof data === 'boolean') {
      return data;
    }
  } catch {
    // RPC not yet deployed; fallback below
  }

  try {
    const admins = await selectRows('profiles', { filters: { role: 'admin', is_active: true } }, supabasePublic);
    return admins.length > 0;
  } catch {
    // ignore
  }
  return false;
}

// Public setup status & society directory
router.get('/setup-status', async (req, res) => {
  try {
    if (!isSupabaseConfigured()) {
      return res.status(500).json({ error: getSupabaseConfigErrorMessage() });
    }
    const client = supabaseAdmin || supabasePublic;
    const societies = await selectRows('societies', { orderBy: 'name', ascending: true }, client);
    const flats = await selectRows('flats', { orderBy: 'flat_number', ascending: true }, client);
    const hasAdmin = await checkHasActiveAdmin();

    res.json({
      hasAdmin,
      mode: 'supabase',
      hasServiceRole: hasServiceRole(),
      societies,
      flats,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const VALID_ROLES = ['resident', 'admin', 'guard', 'staff'];
const PUBLIC_SELF_REGISTER_ROLES = ['resident', 'guard', 'staff'];
const ROLE_LABELS = {
  resident: 'Resident',
  admin: 'Admin',
  guard: 'Security Guard',
  staff: 'Maintenance Staff',
};

// Register new user (Resident, Security Guard, Maintenance Staff, or First-Run Admin)
router.post('/register', async (req, res) => {
  try {
    if (!isSupabaseConfigured()) {
      return res.status(500).json({ error: getSupabaseConfigErrorMessage() });
    }

    const {
      full_name,
      phone,
      email,
      password,
      confirm_password,
      role: requestedRole,
      society_id,
      flat_id,
      staff_specialty,
    } = req.body || {};

    const cleanName = String(full_name || '').trim();
    const cleanPhone = String(phone || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const passStr = String(password || '');
    const selectedRole = String(requestedRole || 'resident').trim().toLowerCase();
    const cleanSpecialty = String(staff_specialty || '').trim();

    if (!cleanName || cleanName.length < 2) {
      return res.status(400).json({ error: 'Full name is required (at least 2 characters).' });
    }
    if (cleanPhone && cleanPhone.replace(/\D/g, '').length < 7) {
      return res.status(400).json({ error: 'Please enter a valid mobile number.' });
    }
    if (!cleanEmail || !EMAIL_REGEX.test(cleanEmail)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (!passStr || passStr.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    }
    if (confirm_password !== undefined && passStr !== String(confirm_password || '')) {
      return res.status(400).json({ error: 'Password and Confirm Password do not match.' });
    }
    if (!VALID_ROLES.includes(selectedRole)) {
      return res.status(400).json({ error: 'Invalid account role selected.' });
    }

    if (!PUBLIC_SELF_REGISTER_ROLES.includes(selectedRole)) {
      const adminAlreadyExists = await checkHasActiveAdmin();
      if (adminAlreadyExists) {
        return res.status(403).json({
          error:
            'An Admin account already exists. Only an existing Admin can create additional Admin accounts.',
        });
      }
    }

    const readClient = supabaseAdmin || supabasePublic;
    let resolvedSocietyId = society_id ? String(society_id).trim() : null;
    if (resolvedSocietyId) {
      const soc = await selectOne('societies', { id: resolvedSocietyId }, readClient).catch(() => null);
      if (!soc) {
        return res.status(400).json({ error: 'Selected housing society was not found.' });
      }
    } else {
      const societies = await selectRows('societies', { limit: 1 }, readClient).catch(() => []);
      resolvedSocietyId = societies[0]?.id || null;
    }

    let resolvedFlatId = null;
    if (selectedRole === 'resident' && flat_id) {
      const cleanFlatId = String(flat_id).trim();
      const flat = await selectOne('flats', { id: cleanFlatId }, readClient).catch(() => null);
      if (!flat || (resolvedSocietyId && flat.society_id !== resolvedSocietyId)) {
        return res.status(400).json({ error: 'Selected Wing & Flat does not belong to this society.' });
      }
      resolvedFlatId = flat.id;
    }

    const userMetadata = {
      full_name: cleanName,
      phone: cleanPhone,
      role: selectedRole,
      society_id: resolvedSocietyId,
      flat_id: resolvedFlatId,
      staff_specialty: selectedRole === 'staff' ? cleanSpecialty : '',
      personal_qr_token: selectedRole === 'resident' ? makePersonalQrToken() : null,
    };

    if (hasServiceRole()) {
      const existingProfile = await selectOne('profiles', { email: cleanEmail }, supabaseAdmin);
      if (existingProfile) {
        return res.status(409).json({
          error: 'An account with this email address is already registered. Please sign in instead.',
        });
      }

      const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
        email: cleanEmail,
        password: passStr,
        email_confirm: true,
        user_metadata: userMetadata,
      });

      if (createErr) {
        if (isDuplicateAuthError(createErr)) {
          return res.status(409).json({
            error: 'An account with this email address is already registered. Please sign in instead.',
          });
        }
        return res.status(400).json({ error: createErr.message });
      }

      let profile = await ensureProfileFromAuthUser(created.user, supabaseAdmin);
      profile = await ensureDefaultSocietyForAdmin(profile, supabaseAdmin);

      const anonSignInClient = createAnonSupabaseClient();
      const { data: signInData, error: signInErr } = await anonSignInClient.auth.signInWithPassword({
        email: cleanEmail,
        password: passStr,
      });
      if (signInErr || !signInData?.session) {
        return res.status(400).json({ error: signInErr?.message || 'Could not establish session' });
      }

      setSessionCookies(req, res, signInData.session);
      const enriched = await enrichUser(profile, supabaseAdmin);
      return res.status(201).json({ user: enriched });
    }

    // Standard Supabase Auth signUp using publishable key
    const anonSignUpClient = createAnonSupabaseClient();
    const { data: signUpData, error: signUpErr } = await anonSignUpClient.auth.signUp({
      email: cleanEmail,
      password: passStr,
      options: {
        emailRedirectTo: getAuthRedirectUrl(req),
        data: userMetadata,
      },
    });

    if (signUpErr) {
      if (isDuplicateAuthError(signUpErr)) {
        return res.status(409).json({
          error: 'An account with this email address is already registered. Please sign in instead.',
        });
      }
      if (String(signUpErr.message || '').toLowerCase().includes('confirmation email')) {
        return res.status(400).json({
          error:
            'Supabase Auth failed to send the confirmation email. In Supabase Dashboard → Authentication → Providers → Email, disable "Confirm email" (or configure custom SMTP / add SUPABASE_SERVICE_ROLE_KEY).',
        });
      }
      return res.status(400).json({ error: signUpErr.message });
    }

    // Supabase returns an empty identities array when email already exists under confirm-email mode
    if (signUpData?.user && Array.isArray(signUpData.user.identities) && signUpData.user.identities.length === 0) {
      return res.status(409).json({
        error: 'An account with this email address is already registered. Please sign in instead.',
      });
    }

    if (signUpData?.session?.access_token && signUpData?.user) {
      const sbClient = getSupabaseClient(signUpData.session.access_token);
      let profile = await ensureProfileFromAuthUser(signUpData.user, sbClient);
      profile = await ensureDefaultSocietyForAdmin(profile, sbClient);
      setSessionCookies(req, res, signUpData.session);
      const enriched = await enrichUser(profile, sbClient);
      return res.status(201).json({ user: enriched });
    }

    return res.status(202).json({
      pendingConfirmation: true,
      message:
        'Registration successful! Please check your email inbox and click the verification link to activate your account before signing in.',
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Login via Supabase Auth with server-side database role verification
router.post('/login', async (req, res) => {
  try {
    if (!isSupabaseConfigured()) {
      return res.status(500).json({ error: getSupabaseConfigErrorMessage() });
    }

    const { email, password, role } = req.body || {};
    const selectedRole = String(role || '').trim().toLowerCase();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const passStr = String(password || '');

    if (!VALID_ROLES.includes(selectedRole)) {
      return res.status(400).json({
        error: 'Please select your role (Resident, Admin, Security Guard, or Management Staff).',
      });
    }
    if (!cleanEmail || !EMAIL_REGEX.test(cleanEmail)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (!passStr) {
      return res.status(400).json({ error: 'Password is required.' });
    }

    const anonLoginClient = createAnonSupabaseClient();
    const { data, error } = await anonLoginClient.auth.signInWithPassword({
      email: cleanEmail,
      password: passStr,
    });

    if (error || !data?.user || !data?.session?.access_token) {
      const rawMsg = String(error?.message || '').toLowerCase();
      const msg = rawMsg.includes('email not confirmed')
        ? 'Your email address is not verified yet. Please check your inbox and click the confirmation link before signing in.'
        : 'Incorrect email or password. Please check your credentials and try again.';
      return res.status(401).json({ error: msg });
    }

    const sbClient = getSupabaseClient(data.session.access_token);
    const profile = await ensureProfileFromAuthUser(data.user, sbClient);

    if (!profile) {
      clearSessionCookie(req, res);
      return res.status(404).json({ error: 'User profile not found in Supabase.' });
    }
    if (!profile.is_active) {
      clearSessionCookie(req, res);
      return res.status(403).json({ error: 'This account has been deactivated. Contact society admin.' });
    }
    if (profile.role !== selectedRole) {
      clearSessionCookie(req, res);
      return res.status(403).json({
        error: `Selected role (${ROLE_LABELS[selectedRole] || selectedRole}) does not match your registered role (${ROLE_LABELS[profile.role] || profile.role}). Please select the correct role.`,
      });
    }

    setSessionCookies(req, res, data.session);
    const enriched = await enrichUser(profile, sbClient);
    return res.json({ user: enriched });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Establish backend session cookie from Supabase confirmation redirect token
router.post('/session', async (req, res) => {
  try {
    if (!isSupabaseConfigured()) {
      return res.status(500).json({ error: getSupabaseConfigErrorMessage() });
    }
    const { access_token, refresh_token } = req.body || {};
    if (!access_token) {
      return res.status(400).json({ error: 'Access token is required' });
    }

    const verifier = supabaseAdmin || supabasePublic;
    const { data, error } = await verifier.auth.getUser(String(access_token));
    if (error || !data?.user) {
      return res.status(401).json({ error: 'Invalid or expired authentication token' });
    }

    const sbClient = getSupabaseClient(String(access_token));
    const profile = await ensureProfileFromAuthUser(data.user, sbClient);
    if (!profile.is_active) {
      return res.status(403).json({ error: 'This account has been deactivated.' });
    }

    setSessionCookies(req, res, {
      access_token: String(access_token),
      refresh_token: refresh_token ? String(refresh_token) : undefined,
    });
    const enriched = await enrichUser(profile, sbClient);
    return res.json({ user: enriched });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Logout
router.post('/logout', (req, res) => {
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

// Current authenticated user
router.get('/me', async (req, res) => {
  try {
    const user = await resolveUserFromRequest(req, res);
    if (!user) {
      return res.status(401).json({ error: 'Not authenticated' });
    }
    const enriched = await enrichUser(user, req.supabase);
    return res.json({ user: enriched });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Update own profile & password
router.patch('/profile', requireAuth, async (req, res) => {
  try {
    const { full_name, phone, current_password, new_password } = req.body || {};
    const updates = { updated_at: new Date().toISOString() };

    if (full_name && String(full_name).trim().length >= 2) {
      updates.full_name = String(full_name).trim();
    }
    if (phone !== undefined) {
      updates.phone = String(phone).trim();
    }

    if (new_password) {
      if (String(new_password).length < 6) {
        return res.status(400).json({ error: 'New password must be at least 6 characters' });
      }
      if (!current_password) {
        return res.status(400).json({ error: 'Current password is required to change password' });
      }
      const authClient = createAnonSupabaseClient();
      const { data: verifyData, error: verifyErr } = await authClient.auth.signInWithPassword({
        email: req.user.email,
        password: String(current_password),
      });
      if (verifyErr || !verifyData?.session) {
        return res.status(400).json({ error: 'Current password is incorrect' });
      }

      if (supabaseAdmin) {
        const { error } = await supabaseAdmin.auth.admin.updateUserById(req.user.id, {
          password: String(new_password),
        });
        if (error) return res.status(400).json({ error: error.message });
      } else {
        await authClient.auth.setSession({
          access_token: verifyData.session.access_token,
          refresh_token: verifyData.session.refresh_token,
        });
        const { error } = await authClient.auth.updateUser({ password: String(new_password) });
        if (error) return res.status(400).json({ error: error.message });
        setSessionCookies(req, res, verifyData.session);
      }
    }

    const updated = await updateRows('profiles', { id: req.user.id }, updates, req.supabase);
    const enriched = await enrichUser(updated[0], req.supabase);
    return res.json({ user: enriched });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Upload profile photo to Supabase Storage
router.post('/avatar', requireAuth, uploadMiddleware.single('avatar'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Please select an image file (JPG, PNG, or WEBP)' });
    }
    const avatarUrl = await saveUploadedFile(req.file, 'avatars', req.supabase);
    const updated = await updateRows(
      'profiles',
      { id: req.user.id },
      { avatar_url: avatarUrl, updated_at: new Date().toISOString() },
      req.supabase
    );
    const enriched = await enrichUser(updated[0], req.supabase);
    return res.json({ user: enriched, avatar_url: avatarUrl });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Regenerate personal Resident QR token & get QR Data URL
router.post('/regenerate-qr', requireAuth, async (req, res) => {
  try {
    if (req.user.role !== 'resident') {
      return res.status(403).json({ error: 'Only residents have a personal gate QR pass' });
    }
    const newToken = makePersonalQrToken();
    const updated = await updateRows(
      'profiles',
      { id: req.user.id },
      { personal_qr_token: newToken, updated_at: new Date().toISOString() },
      req.supabase
    );
    const qrDataUrl = await QRCode.toDataURL(newToken, { width: 280, margin: 2 });
    const enriched = await enrichUser(updated[0], req.supabase);
    return res.json({ user: enriched, qrDataUrl });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Render QR code PNG data URL for any authorized token
router.get('/qr-image', requireAuth, async (req, res) => {
  try {
    const token = String(req.query.token || '').trim();
    if (!token) return res.status(400).json({ error: 'QR token required' });
    const qrDataUrl = await QRCode.toDataURL(token, {
      width: 280,
      margin: 2,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    });
    return res.json({ qrDataUrl });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

export default router;
