import { apiFetch, showInlineAlert } from '../common/helpers.js';
import { getSupabaseBrowserClient } from '../config/supabase.js';

const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

async function handleAuthCallbackOrSession() {
  // 1. Handle Supabase redirect hash errors or tokens (#access_token=... or #error_description=...)
  if (window.location.hash) {
    const hashParams = new URLSearchParams(window.location.hash.slice(1));
    const errDesc = hashParams.get('error_description') || hashParams.get('error');
    if (errDesc) {
      showInlineAlert('login-alert', decodeURIComponent(errDesc.replace(/\+/g, ' ')), 'error');
      history.replaceState(null, '', window.location.pathname);
    } else {
      const accessToken = hashParams.get('access_token');
      const refreshToken = hashParams.get('refresh_token');
      if (accessToken) {
        try {
          const { user } = await apiFetch('/api/auth/session', {
            method: 'POST',
            body: JSON.stringify({ access_token: accessToken, refresh_token: refreshToken }),
          });
          history.replaceState(null, '', window.location.pathname);
          window.location.href = `/pages/${user.role}/dashboard.html`;
          return;
        } catch (err) {
          showInlineAlert('login-alert', err.message, 'error');
        }
      }
    }
  }

  // 2. Handle PKCE confirmation redirect (?code=...)
  const queryParams = new URLSearchParams(window.location.search);
  const code = queryParams.get('code');
  if (code) {
    try {
      const sb = await getSupabaseBrowserClient();
      const { data, error } = await sb.auth.exchangeCodeForSession(code);
      if (error) throw new Error(error.message);
      if (data?.session?.access_token) {
        const { user } = await apiFetch('/api/auth/session', {
          method: 'POST',
          body: JSON.stringify({
            access_token: data.session.access_token,
            refresh_token: data.session.refresh_token,
          }),
        });
        window.location.href = `/pages/${user.role}/dashboard.html`;
        return;
      }
    } catch (err) {
      showInlineAlert('login-alert', err.message, 'error');
    }
  }

  // 3. Maintain login session after page refresh (unless switching to a different ?role=...)
  const requestedRole = new URLSearchParams(window.location.search).get('role')?.trim().toLowerCase();
  try {
    const me = await apiFetch('/api/auth/me');
    if (me?.user?.role) {
      if (!requestedRole || !VALID_ROLES.includes(requestedRole) || me.user.role === requestedRole) {
        window.location.href = `/pages/${me.user.role}/dashboard.html`;
        return;
      }
    }
  } catch {
    // not logged in
  }

  // 4. Surface helpful server config diagnostic if Supabase env vars are missing
  try {
    const cfg = await apiFetch('/api/config/public');
    const alertBox = document.getElementById('login-alert');
    if (cfg && cfg.configured === false && cfg.configError && alertBox && !alertBox.innerHTML.trim()) {
      showInlineAlert('login-alert', cfg.configError, 'error');
    }
  } catch {
    // ignore
  }
}

const VALID_ROLES = ['resident', 'admin', 'guard', 'staff'];

document.addEventListener('DOMContentLoaded', () => {
  handleAuthCallbackOrSession();

  const roleSelect = document.getElementById('login-role');
  const queryRole = new URLSearchParams(window.location.search).get('role')?.trim().toLowerCase();
  if (roleSelect && queryRole && VALID_ROLES.includes(queryRole)) {
    roleSelect.value = queryRole;
  }

  const form = document.getElementById('login-form');
  const submitBtn = document.getElementById('login-submit-btn');

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    showInlineAlert('login-alert', '');

    const role = (roleSelect?.value || '').trim().toLowerCase();
    const email = document.getElementById('login-email').value.trim().toLowerCase();
    const password = document.getElementById('login-password').value;

    if (!VALID_ROLES.includes(role)) {
      showInlineAlert('login-alert', 'Please select your role before signing in.', 'error');
      return;
    }
    if (!EMAIL_REGEX.test(email)) {
      showInlineAlert('login-alert', 'Please enter a valid email address.', 'error');
      return;
    }
    if (!password) {
      showInlineAlert('login-alert', 'Please enter your password.', 'error');
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Signing in...';

    try {
      const { user } = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password, role }),
      });
      showInlineAlert('login-alert', 'Sign in successful! Redirecting to your dashboard...', 'success');
      window.location.href = `/pages/${user.role}/dashboard.html`;
    } catch (err) {
      showInlineAlert('login-alert', err.message, 'error');
      submitBtn.disabled = false;
      submitBtn.textContent = 'Sign In';
    }
  });
});
