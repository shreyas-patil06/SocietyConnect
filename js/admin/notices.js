import { initRolePage } from '../auth/role-access.js';
import {
  apiFetch,
  escHtml,
  formatDateTime,
  showInlineAlert,
  showToast,
  statusBadge,
} from '../common/helpers.js';

async function loadNotices() {
  const { notices } = await apiFetch('/api/notices');
  const tbody = document.getElementById('admin-notices-tbody');
  tbody.innerHTML = notices.length
    ? notices
        .map(
          (n) => `
        <tr>
          <td>
            <strong>${n.is_pinned ? '📌 ' : ''}${escHtml(n.title)}</strong>
            <div style="font-size:12px;color:#6B7280;margin-top:2px;">${escHtml(n.content.slice(0, 120))}</div>
          </td>
          <td>${statusBadge(n.category)}</td>
          <td>${n.event_date ? formatDateTime(n.event_date) : '—'}</td>
          <td>${formatDateTime(n.created_at)}</td>
          <td>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button class="btn btn-sm btn-outline pin-notice-btn" data-id="${escHtml(n.id)}" data-pinned="${n.is_pinned ? '1' : '0'}">${n.is_pinned ? 'Unpin' : 'Pin'}</button>
              <button class="btn btn-sm btn-soft-danger del-notice-btn" data-id="${escHtml(n.id)}">Delete</button>
            </div>
          </td>
        </tr>`
        )
        .join('')
    : '<tr><td colspan="5" class="empty-state">No notices or events published yet.</td></tr>';

  document.querySelectorAll('.pin-notice-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await apiFetch(`/api/notices/${btn.dataset.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ is_pinned: btn.dataset.pinned !== '1' }),
        });
        await loadNotices();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  document.querySelectorAll('.del-notice-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await apiFetch(`/api/notices/${btn.dataset.id}`, { method: 'DELETE' });
        showToast('Notice deleted', 'success');
        await loadNotices();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  const user = await initRolePage('admin');
  if (!user) return;
  await loadNotices();

  document.getElementById('admin-notice-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    showInlineAlert('notice-alert', '');
    const btn = document.getElementById('notice-submit-btn');
    btn.disabled = true;
    btn.textContent = 'Publishing...';
    try {
      const eventDateVal = document.getElementById('notice-event-date').value;
      await apiFetch('/api/notices', {
        method: 'POST',
        body: JSON.stringify({
          title: document.getElementById('notice-title').value.trim(),
          category: document.getElementById('notice-category').value,
          location: document.getElementById('notice-location').value.trim(),
          event_date: eventDateVal ? new Date(eventDateVal).toISOString() : null,
          content: document.getElementById('notice-content').value.trim(),
          is_pinned: document.getElementById('notice-pinned').checked,
        }),
      });
      e.target.reset();
      showInlineAlert('notice-alert', 'Notice published and society members notified.', 'success');
      showToast('Notice published', 'success');
      await loadNotices();
    } catch (err) {
      showInlineAlert('notice-alert', err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Publish Notice';
    }
  });
});
