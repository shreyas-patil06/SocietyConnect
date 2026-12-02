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

async function loadFacilitiesAndBookings() {
  const [{ facilities }, { bookings }] = await Promise.all([
    apiFetch('/api/facilities'),
    apiFetch('/api/facilities/bookings'),
  ]);

  const facTbody = document.getElementById('resident-facilities-tbody');
  facTbody.innerHTML = facilities.length
    ? facilities
        .map(
          (f) => `
        <tr>
          <td>
            <strong>${escHtml(f.name)}</strong>
            ${f.description ? `<div style="font-size:12px;color:#6B7280;">${escHtml(f.description)}</div>` : ''}
          </td>
          <td>${escHtml(f.location || 'Clubhouse')}</td>
          <td>${escHtml(f.open_hours)}</td>
          <td>${escHtml(f.capacity)}</td>
          <td>${Number(f.booking_fee) > 0 ? formatCurrency(f.booking_fee) : 'Free'}</td>
          <td>${statusBadge(f.status)}</td>
        </tr>`
        )
        .join('')
    : '<tr><td colspan="6" class="empty-state">No society facilities configured yet.</td></tr>';

  const select = document.getElementById('book-facility-id');
  const available = facilities.filter((f) => f.status === 'Available');
  select.innerHTML = available.length
    ? available
        .map((f) => `<option value="${escHtml(f.id)}">${escHtml(f.name)} (${Number(f.booking_fee) > 0 ? formatCurrency(f.booking_fee) : 'Free'})</option>`)
        .join('')
    : '<option value="">No facilities available for booking</option>';

  const bookTbody = document.getElementById('resident-bookings-tbody');
  bookTbody.innerHTML = bookings.length
    ? bookings
        .map(
          (b) => `
        <tr>
          <td><strong>${escHtml(b.facility_name)}</strong><br><small style="color:#6B7280;">${escHtml(b.purpose)}</small></td>
          <td>${formatDate(b.booking_date)}</td>
          <td>${escHtml(b.time_slot)}</td>
          <td>${statusBadge(b.status)}</td>
          <td>${escHtml(b.admin_remarks || '—')}</td>
          <td>
            ${
              ['Pending', 'Approved'].includes(b.status)
                ? `<button class="btn btn-sm btn-outline cancel-booking-btn" data-id="${escHtml(b.id)}">Cancel</button>`
                : '—'
            }
          </td>
        </tr>`
        )
        .join('')
    : '<tr><td colspan="6" class="empty-state">No facility bookings yet.</td></tr>';

  document.querySelectorAll('.cancel-booking-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await apiFetch(`/api/facilities/bookings/${btn.dataset.id}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'Cancelled' }),
        });
        showToast('Booking cancelled', 'success');
        await loadFacilitiesAndBookings();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  const user = await initRolePage('resident');
  if (!user) return;

  const dateInput = document.getElementById('book-date');
  if (dateInput) dateInput.min = new Date().toISOString().slice(0, 10);

  await loadFacilitiesAndBookings();

  document.getElementById('facility-booking-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    showInlineAlert('booking-alert', '');
    const btn = document.getElementById('booking-submit-btn');
    btn.disabled = true;
    btn.textContent = 'Submitting...';
    try {
      await apiFetch('/api/facilities/bookings', {
        method: 'POST',
        body: JSON.stringify({
          facility_id: document.getElementById('book-facility-id').value,
          booking_date: document.getElementById('book-date').value,
          time_slot: document.getElementById('book-slot').value,
          purpose: document.getElementById('book-purpose').value.trim(),
        }),
      });
      e.target.reset();
      showInlineAlert('booking-alert', 'Facility booking request submitted to Admin.', 'success');
      showToast('Booking requested', 'success');
      await loadFacilitiesAndBookings();
    } catch (err) {
      showInlineAlert('booking-alert', err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Request Booking';
    }
  });
});
