import { initRolePage } from '../auth/role-access.js';
import {
  apiFetch,
  escHtml,
  formatDateTime,
  showInlineAlert,
  showToast,
  statusBadge,
} from '../common/helpers.js';

async function loadFlats() {
  const { flats } = await apiFetch('/api/residents/directory');
  const select = document.getElementById('parcel-flat-id');
  select.innerHTML = flats.length
    ? flats
        .map((f) => `<option value="${escHtml(f.id)}">${escHtml(f.label)} (${escHtml(f.occupancy_status)})</option>`)
        .join('')
    : '<option value="">No flats found</option>';
}

async function loadParcels() {
  const { parcels } = await apiFetch('/api/parcels');
  const tbody = document.getElementById('guard-parcels-tbody');
  tbody.innerHTML = parcels.length
    ? parcels
        .map(
          (p) => `
        <tr>
          <td><strong>${escHtml(p.flat_label)}</strong></td>
          <td><strong>${escHtml(p.courier_name)}</strong>${p.tracking_number ? `<br><small style="color:#6B7280;">${escHtml(p.tracking_number)}</small>` : ''}</td>
          <td>${escHtml(p.recipient_name)}</td>
          <td>${formatDateTime(p.received_at)}</td>
          <td>${statusBadge(p.status)}</td>
          <td>
            ${
              p.status === 'At Gate'
                ? `<div style="display:flex;gap:6px;flex-wrap:wrap;">
                     <button class="btn btn-sm btn-primary parcel-status-btn" data-id="${escHtml(p.id)}" data-status="Collected">Hand Over</button>
                     <button class="btn btn-sm btn-outline parcel-status-btn" data-id="${escHtml(p.id)}" data-status="Returned">Return</button>
                   </div>`
                : '—'
            }
          </td>
        </tr>`
        )
        .join('')
    : '<tr><td colspan="6" class="empty-state">No parcels logged at the gate.</td></tr>';

  document.querySelectorAll('.parcel-status-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await apiFetch(`/api/parcels/${btn.dataset.id}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ status: btn.dataset.status }),
        });
        showToast(`Parcel marked ${btn.dataset.status}`, 'success');
        await loadParcels();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  const user = await initRolePage('guard');
  if (!user) return;
  await Promise.all([loadFlats(), loadParcels()]);

  document.getElementById('guard-parcel-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    showInlineAlert('parcel-alert', '');
    const btn = document.getElementById('parcel-submit-btn');
    btn.disabled = true;
    btn.textContent = 'Logging...';
    try {
      await apiFetch('/api/parcels', {
        method: 'POST',
        body: JSON.stringify({
          flat_id: document.getElementById('parcel-flat-id').value,
          courier_name: document.getElementById('parcel-courier').value.trim(),
          recipient_name: document.getElementById('parcel-recipient').value.trim(),
          tracking_number: document.getElementById('parcel-tracking').value.trim(),
          description: document.getElementById('parcel-desc').value.trim(),
        }),
      });
      e.target.reset();
      showInlineAlert('parcel-alert', 'Parcel logged and flat resident notified.', 'success');
      showToast('Parcel logged at gate', 'success');
      await loadParcels();
    } catch (err) {
      showInlineAlert('parcel-alert', err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Log Parcel Arrival';
    }
  });
});
