import { apiFetch, escHtml, showInlineAlert } from '../common/helpers.js';

const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

let allFlats = [];
let hasSocieties = false;

async function redirectIfAuthenticated() {
  try {
    const me = await apiFetch('/api/auth/me');
    if (me?.user?.role) {
      window.location.href = `/pages/${me.user.role}/dashboard.html`;
    }
  } catch {
    // not logged in
  }
}

function renderFlatsForSociety(societyId) {
  const flatSelect = document.getElementById('reg-flat');
  if (!flatSelect) return;

  const matching = allFlats.filter((f) => !societyId || f.society_id === societyId);
  if (!matching.length) {
    flatSelect.innerHTML = '<option value="">No flats available (Admin can assign later)</option>';
    return;
  }

  flatSelect.innerHTML = matching
    .map(
      (f) =>
        `<option value="${escHtml(f.id)}">${escHtml(f.wing)}-${escHtml(f.flat_number)} (Floor ${escHtml(
          f.floor
        )} • ${escHtml(f.occupancy_status)})</option>`
    )
    .join('');
}

function toggleRoleFields() {
  const role = document.getElementById('reg-role')?.value || 'resident';
  const flatGroup = document.getElementById('reg-flat-group');
  const flatSelect = document.getElementById('reg-flat');
  const staffGroup = document.getElementById('reg-staff-group');

  if (flatGroup) {
    flatGroup.style.display = role === 'resident' ? 'block' : 'none';
  }
  if (flatSelect) {
    flatSelect.required = role === 'resident' && flatSelect.options.length > 0 && flatSelect.value !== '';
  }
  if (staffGroup) {
    staffGroup.style.display = role === 'staff' ? 'block' : 'none';
  }
}

async function loadSetupStatus() {
  const societySelect = document.getElementById('reg-society');
  const roleSelect = document.getElementById('reg-role');
  const adminHint = document.getElementById('admin-claim-hint');

  try {
    const status = await apiFetch('/api/auth/setup-status');
    const societies = Array.isArray(status.societies) ? status.societies : [];
    allFlats = Array.isArray(status.flats) ? status.flats : [];
    hasSocieties = societies.length > 0;

    if (societySelect) {
      if (hasSocieties) {
        societySelect.required = true;
        societySelect.innerHTML = societies
          .map(
            (s) =>
              `<option value="${escHtml(s.id)}">${escHtml(s.name)}${s.city ? ` (${escHtml(s.city)})` : ''}</option>`
          )
          .join('');
      } else {
        societySelect.required = false;
        societySelect.innerHTML = '<option value="">Default Housing Society</option>';
      }
      renderFlatsForSociety(societySelect.value);
    }

    if (!status.hasAdmin && roleSelect) {
      if (adminHint) adminHint.style.display = 'block';
      if (!Array.from(roleSelect.options).some((opt) => opt.value === 'admin')) {
        const opt = document.createElement('option');
        opt.value = 'admin';
        opt.textContent = 'Admin (First-Run Society Setup)';
        roleSelect.appendChild(opt);
      }
    } else if (adminHint) {
      adminHint.style.display = 'none';
    }

    const queryRole = new URLSearchParams(window.location.search).get('role')?.trim().toLowerCase();
    if (roleSelect && queryRole && Array.from(roleSelect.options).some((opt) => opt.value === queryRole)) {
      roleSelect.value = queryRole;
    }

    toggleRoleFields();
  } catch (err) {
    hasSocieties = false;
    if (societySelect) {
      societySelect.required = false;
      societySelect.innerHTML = '<option value="">Default Housing Society</option>';
    }
    toggleRoleFields();
    showInlineAlert('register-alert', err.message || 'Unable to load housing society details.', 'error');
  }
}

document.addEventListener('DOMContentLoaded', () => {
  redirectIfAuthenticated();
  loadSetupStatus();

  const roleSelect = document.getElementById('reg-role');
  const societySelect = document.getElementById('reg-society');
  const form = document.getElementById('register-form');
  const submitBtn = document.getElementById('register-submit-btn');

  roleSelect?.addEventListener('change', toggleRoleFields);
  societySelect?.addEventListener('change', () => {
    renderFlatsForSociety(societySelect.value);
    toggleRoleFields();
  });

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    showInlineAlert('register-alert', '');

    const full_name = document.getElementById('reg-name').value.trim();
    const phone = document.getElementById('reg-phone').value.trim();
    const email = document.getElementById('reg-email').value.trim().toLowerCase();
    const password = document.getElementById('reg-password').value;
    const role = (document.getElementById('reg-role').value || 'resident').trim().toLowerCase();
    const society_id = document.getElementById('reg-society').value || null;
    const flat_id = role === 'resident' ? document.getElementById('reg-flat').value || null : null;
    const staff_specialty = role === 'staff' ? document.getElementById('reg-specialty').value.trim() : '';

    if (!full_name || full_name.length < 2) {
      showInlineAlert('register-alert', 'Full name must be at least 2 characters long.', 'error');
      return;
    }
    if (!phone || phone.replace(/\D/g, '').length < 7) {
      showInlineAlert('register-alert', 'Please enter a valid mobile number.', 'error');
      return;
    }
    if (!EMAIL_REGEX.test(email)) {
      showInlineAlert('register-alert', 'Please enter a valid email address.', 'error');
      return;
    }
    if (!password || password.length < 6) {
      showInlineAlert('register-alert', 'Password must be at least 6 characters long.', 'error');
      return;
    }
    if (hasSocieties && !society_id) {
      showInlineAlert('register-alert', 'Please select a housing society.', 'error');
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Creating account...';

    try {
      const data = await apiFetch('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          full_name,
          phone,
          email,
          password,
          role,
          society_id,
          flat_id,
          staff_specialty,
        }),
      });

      if (data.pendingConfirmation) {
        form.reset();
        toggleRoleFields();
        showInlineAlert('register-alert', data.message, 'info');
        submitBtn.disabled = false;
        submitBtn.textContent = 'Create Account';
        return;
      }

      showInlineAlert('register-alert', 'Account created successfully! Redirecting to your dashboard...', 'success');
      window.location.href = `/pages/${data.user.role}/dashboard.html`;
    } catch (err) {
      showInlineAlert('register-alert', err.message, 'error');
      submitBtn.disabled = false;
      submitBtn.textContent = 'Create Account';
    }
  });
});
