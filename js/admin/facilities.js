import { initRolePage } from '../auth/role-access.js';
import {
  apiFetch,
  escHtml,
  formatCurrency,
  formatDate,
  showInlineAlert,
  showToast,
  statusBadge,
} from '../common/helpers.js';

async function loadAll() {
  const [{ facilities }, { bookings }] = await Promise.all([
    apiFetch('/api/facilities'),
    apiFetch('/api/facilities/bookings'),
  ]);

  const facTbody = document.getElementById('admin-facilities-tbody');
  facTbody.innerHTML = facilities.length
    ? facilities
        .map(
          (f) => `
        <tr>
          <td><strong>${escHtml(f.name)}</strong><br><small style="color:#6B7280;">${escHtml(f.location || '')}</small></td>
          <td>${escHtml(f.open_hours)}</td>
          <td>${escHtml(f.capacity)}</td>
          <td>${Number(f.booking_fee) > 0 ? formatCurrency(f.booking_fee) : 'Free'}</td>
          <td>${statusBadge(f.status)}</td>
          <td>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <select class="form-control fac-status-sel" data-id="${escHtml(f.id)}" style="width:auto;padding:4px 8px;font-size:12px;">
                <option value="Available" ${f.status === 'Available' ? 'selected' : ''}>Available</option>
                <option value="Maintenance" ${f.status === 'Maintenance' ? 'selected' : ''}>Maintenance</option>
                <option value="Closed" ${f.status === 'Closed' ? 'selected' : ''}>Closed</option>
              </select>
              <button class="btn btn-sm btn-outline del-fac-btn" data-id="${escHtml(f.id)}">Delete</button>
            </div>
          </td>
        </tr>`
        )
        .join('')
    : '<tr><td colspan="6" class="empty-state">No facilities created yet.</td></tr>';

  document.querySelectorAll('.fac-status-sel').forEach((sel) => {
    sel.addEventListener('change', async () => {
      try {
        await apiFetch(`/api/facilities/${sel.dataset.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: sel.value }),
        });
        showToast('Facility status updated', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  document.querySelectorAll('.del-fac-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await apiFetch(`/api/facilities/${btn.dataset.id}`, { method: 'DELETE' });
        showToast('Facility deleted', 'success');
        await loadAll();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  const bookTbody = document.getElementById('admin-bookings-tbody');
  bookTbody.innerHTML = bookings.length
    ? bookings
        .map(
          (b) => `
        <tr>
          <td><strong>${escHtml(b.facility_name)}</strong><br><small style="color:#6B7280;">${escHtml(b.purpose)}</small></td>
          <td>${escHtml(b.resident_name)} (${escHtml(b.flat_label)})</td>
          <td>${formatDate(b.booking_date)}<br><small style="color:#6B7280;">${escHtml(b.time_slot)}</small></td>
          <td>${statusBadge(b.status)}</td>
          <td>
            ${
              b.status === 'Pending'
                ? `<div style="display:flex;gap:6px;">
                     <button class="btn btn-sm btn-primary book-act-btn" data-id="${escHtml(b.id)}" data-status="Approved">Approve</button>
                     <button class="btn btn-sm btn-soft-danger book-act-btn" data-id="${escHtml(b.id)}" data-status="Rejected">Reject</button>
                   </div>`
                : escHtml(b.admin_remarks || '—')
            }
          </td>
        </tr>`
        )
        .join('')
    : '<tr><td colspan="5" class="empty-state">No booking requests yet.</td></tr>';

  document.querySelectorAll('.book-act-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await apiFetch(`/api/facilities/bookings/${btn.dataset.id}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ status: btn.dataset.status }),
        });
        showToast(`Booking ${btn.dataset.status}`, 'success');
        await loadAll();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  const user = await initRolePage('admin');
  if (!user) return;
  await loadAll();

  document.getElementById('admin-facility-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    showInlineAlert('fac-alert', '');
    const btn = document.getElementById('fac-submit-btn');
    btn.disabled = true;
    btn.textContent = 'Saving...';
    try {
      await apiFetch('/api/facilities', {
        method: 'POST',
        body: JSON.stringify({
          name: document.getElementById('fac-name').value.trim(),
          location: document.getElementById('fac-location').value.trim(),
          capacity: Number(document.getElementById('fac-capacity').value) || 20,
          booking_fee: Number(document.getElementById('fac-fee').value) || 0,
          open_hours: document.getElementById('fac-hours').value.trim(),
          description: document.getElementById('fac-desc').value.trim(),
        }),
      });
      e.target.reset();
      showInlineAlert('fac-alert', 'Facility added to Supabase successfully.', 'success');
      showToast('Facility created', 'success');
      await loadAll();
    } catch (err) {
      showInlineAlert('fac-alert', err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Add Facility';
    }
  });
});
