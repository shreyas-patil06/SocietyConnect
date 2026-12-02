import { initRolePage } from '../auth/role-access.js';
import {
  apiFetch,
  escHtml,
  formatDateTime,
  showToast,
  statusBadge,
} from '../common/helpers.js';

async function loadNotices() {
  const { notices } = await apiFetch('/api/notices');
  const container = document.getElementById('notices-list-container');
  container.innerHTML = notices.length
    ? notices
        .map(
          (n) => `
        <div class="card" style="margin-bottom:14px;">
          <div class="card-header">
            <div>
              <h2 class="card-title">${n.is_pinned ? '📌 ' : ''}${escHtml(n.title)}</h2>
              <p class="card-subtitle">Posted by ${escHtml(n.author_name)} • ${formatDateTime(n.created_at)}${n.location ? ` • Location: ${escHtml(n.location)}` : ''}</p>
            </div>
            <div>${statusBadge(n.category)}</div>
          </div>
          <p style="font-size:14px;line-height:1.6;color:#374151;white-space:pre-wrap;">${escHtml(n.content)}</p>
          ${n.event_date ? `<div style="margin-top:10px;font-size:12.5px;color:#2563EB;font-weight:600;">Event Schedule: ${formatDateTime(n.event_date)}</div>` : ''}
        </div>`
        )
        .join('')
    : '<div class="card"><div class="empty-state">No notices or events posted yet.</div></div>';
}

document.addEventListener('DOMContentLoaded', async () => {
  const expectedRole = document.body.getAttribute('data-role') || null;
  const user = await initRolePage(expectedRole);
  if (!user) return;
  try {
    await loadNotices();
  } catch (err) {
    showToast(err.message, 'error');
  }
});
