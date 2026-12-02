import { initRolePage } from '../auth/role-access.js';
import {
  apiFetch,
  escHtml,
  formatDateTime,
  showToast,
  statusBadge,
} from '../common/helpers.js';

async function loadParcels() {
  const { parcels } = await apiFetch('/api/parcels');
  const tbody = document.getElementById('resident-parcels-tbody');
  tbody.innerHTML = parcels.length
    ? parcels
        .map(
          (p) => `
        <tr>
          <td><strong>${escHtml(p.courier_name)}</strong>${p.tracking_number ? `<br><small style="color:#6B7280;">Tracking: ${escHtml(p.tracking_number)}</small>` : ''}</td>
          <td>${escHtml(p.recipient_name)}</td>
          <td>${escHtml(p.description || p.notes || '—')}</td>
          <td>${formatDateTime(p.received_at)}</td>
          <td>${statusBadge(p.status)}</td>
          <td>
            ${
              p.status === 'At Gate'
                ? `<button class="btn btn-sm btn-primary collect-parcel-btn" data-id="${escHtml(p.id)}">Confirm Collected</button>`
                : p.collected_at
                ? `<small style="color:#6B7280;">Collected ${formatDateTime(p.collected_at)}</small>`
                : '—'
            }
          </td>
        </tr>`
        )
        .join('')
    : '<tr><td colspan="6" class="empty-state">No parcels recorded for your flat yet.</td></tr>';

  document.querySelectorAll('.collect-parcel-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await apiFetch(`/api/parcels/${btn.dataset.id}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'Collected' }),
        });
        showToast('Parcel marked as collected', 'success');
        await loadParcels();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  const user = await initRolePage('resident');
  if (!user) return;
  await loadParcels();
});
