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
  const tbody = document.getElementById('admin-parcels-tbody');
  tbody.innerHTML = parcels.length
    ? parcels
        .map(
          (p) => `
        <tr>
          <td><strong>${escHtml(p.flat_label)}</strong></td>
          <td><strong>${escHtml(p.courier_name)}</strong>${p.tracking_number ? `<br><small style="color:#6B7280;">${escHtml(p.tracking_number)}</small>` : ''}</td>
          <td>${escHtml(p.recipient_name)}</td>
          <td>${escHtml(p.guard_name || 'Gate Guard')}</td>
          <td>${formatDateTime(p.received_at)}</td>
          <td>${statusBadge(p.status)}</td>
          <td>
            ${
              p.status === 'At Gate'
                ? `<button class="btn btn-sm btn-primary admin-parcel-collect" data-id="${escHtml(p.id)}">Mark Collected</button>`
                : p.collected_at
                ? formatDateTime(p.collected_at)
                : '—'
            }
          </td>
        </tr>`
        )
        .join('')
    : '<tr><td colspan="7" class="empty-state">No parcels recorded yet.</td></tr>';

  document.querySelectorAll('.admin-parcel-collect').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await apiFetch(`/api/parcels/${btn.dataset.id}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'Collected' }),
        });
        showToast('Parcel marked Collected', 'success');
        await loadParcels();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  const user = await initRolePage('admin');
  if (!user) return;
  await loadParcels();
});
