import { apiFetch, escHtml, safeUrl, showToast } from '../common/helpers.js';
import { markAllNotificationsRead, refreshHeaderNotifications } from '../common/notifications.js';

const ICONS = {
  dashboard: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
  visitors: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
  qr: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><path d="M14 14h3v3h-3z"/><path d="M17 17h4v4h-4z"/><path d="M14 20h2"/></svg>',
  complaints: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>',
  bills: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg>',
  emergency: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
  bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>',
  user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>',
  chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>',
  shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
  facilities: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/><path d="M9 21v-6h6v6"/></svg>',
  parcels: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>',
  notices: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 11l18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/></svg>',
};

const ROLE_NAV = {
  resident: {
    main: [
      { label: 'Dashboard', href: '/pages/resident/dashboard.html', icon: 'dashboard' },
      { label: 'Visitors & QR', href: '/pages/resident/visitors.html', icon: 'qr' },
      { label: 'Complaints', href: '/pages/resident/complaints.html', icon: 'complaints' },
      { label: 'Maintenance Bills', href: '/pages/resident/maintenance-bills.html', icon: 'bills' },
      { label: 'Facilities', href: '/pages/resident/facilities.html', icon: 'facilities' },
      { label: 'Parcels', href: '/pages/resident/parcels.html', icon: 'parcels' },
      { label: 'Notices & Events', href: '/pages/resident/notices.html', icon: 'notices' },
      { label: 'Emergency SOS', href: '/pages/resident/emergency.html', icon: 'emergency' },
    ],
    account: [
      { label: 'Notifications', href: '/pages/resident/notifications.html', icon: 'bell' },
      { label: 'My Profile', href: '/pages/resident/profile.html', icon: 'user' },
    ],
    promo: {
      title: 'Emergency SOS Ready',
      desc: 'Alert gate security and society admins instantly in an urgent situation.',
      cta: 'Trigger Emergency',
      href: '/pages/resident/emergency.html',
    },
  },
  guard: {
    main: [
      { label: 'Gate Dashboard', href: '/pages/guard/dashboard.html', icon: 'dashboard' },
      { label: 'QR Scanner', href: '/pages/guard/qr-scanner.html', icon: 'qr' },
      { label: 'Visitor Entry', href: '/pages/guard/visitor-entry.html', icon: 'visitors' },
      { label: 'Walk-In OTP Gate', href: '/pages/guard/walk-in-verification.html', icon: 'shield' },
      { label: 'Visitor History', href: '/pages/guard/visitor-history.html', icon: 'chart' },
      { label: 'Parcels', href: '/pages/guard/parcels.html', icon: 'parcels' },
      { label: 'Notices & Events', href: '/pages/guard/notices.html', icon: 'notices' },
      { label: 'Emergency Alerts', href: '/pages/guard/emergency-alerts.html', icon: 'emergency' },
    ],
    account: [],
    promo: {
      title: 'Main Gate Security',
      desc: 'Scan resident/guest QR passes or verify walk-in visitors via resident approval & OTP.',
      cta: 'Open QR Scanner',
      href: '/pages/guard/qr-scanner.html',
    },
  },
  staff: {
    main: [
      { label: 'Staff Dashboard', href: '/pages/staff/dashboard.html', icon: 'dashboard' },
      { label: 'Assigned Tasks', href: '/pages/staff/assigned-complaints.html', icon: 'complaints' },
      { label: 'Notices & Events', href: '/pages/staff/notices.html', icon: 'notices' },
    ],
    account: [],
    promo: {
      title: 'Maintenance Queue',
      desc: 'Accept assigned complaints, log repair progress, and resolve resident tickets.',
      cta: 'View Assigned Tasks',
      href: '/pages/staff/assigned-complaints.html',
    },
  },
  admin: {
    main: [
      { label: 'Dashboard', href: '/pages/admin/dashboard.html', icon: 'dashboard' },
      { label: 'Residents & Flats', href: '/pages/admin/residents.html', icon: 'user' },
      { label: 'Visitors & Logs', href: '/pages/admin/visitors.html', icon: 'visitors' },
      { label: 'Complaints', href: '/pages/admin/complaints.html', icon: 'complaints' },
      { label: 'Staff & Guards', href: '/pages/admin/staff-management.html', icon: 'shield' },
      { label: 'Maintenance Bills', href: '/pages/admin/maintenance-bills.html', icon: 'bills' },
      { label: 'Payment Receipts', href: '/pages/admin/payments.html', icon: 'qr' },
      { label: 'Facilities', href: '/pages/admin/facilities.html', icon: 'facilities' },
      { label: 'Parcels', href: '/pages/admin/parcels.html', icon: 'parcels' },
      { label: 'Notices & Events', href: '/pages/admin/notices.html', icon: 'notices' },
      { label: 'Emergency Alerts', href: '/pages/admin/emergency-alerts.html', icon: 'emergency' },
      { label: 'Reports', href: '/pages/admin/reports.html', icon: 'chart' },
    ],
    account: [],
    promo: {
      title: 'Society Control',
      desc: 'Review payment receipts, assign maintenance tickets, and monitor gate security.',
      cta: 'Verify Payments',
      href: '/pages/admin/payments.html',
    },
  },
};

let cachedUser = null;
let shellRendered = false;
let notifTimerId = null;
let globalListenersBound = false;
let loadingModulePath = null;
let latestNavToken = 0;
let activePageCleanups = [];
let activePageIntervals = [];
const pageRegistry = new Map();

function normalizePath(href) {
  try {
    return new URL(href, window.location.origin).pathname;
  } catch {
    return '';
  }
}

function detectCurrentScriptPath() {
  if (loadingModulePath) return loadingModulePath;
  const scripts = Array.from(document.querySelectorAll('script[type="module"][src*="/js/"]'));
  const last = scripts[scripts.length - 1];
  return last ? normalizePath(last.getAttribute('src')) : '';
}

function registerPageInterval(fn, ms) {
  const id = window.setInterval(fn, ms);
  activePageIntervals.push(id);
  return id;
}

function registerPageCleanup(fn) {
  if (typeof fn === 'function') {
    activePageCleanups.push(fn);
  }
}

function cleanupActivePage() {
  while (activePageIntervals.length > 0) {
    window.clearInterval(activePageIntervals.pop());
  }
  while (activePageCleanups.length > 0) {
    const fn = activePageCleanups.pop();
    try {
      fn();
    } catch {
      // ignore cleanup errors
    }
  }
  document.querySelectorAll('[data-page-modal="true"]').forEach((el) => el.remove());
}

function markExistingModals() {
  document.querySelectorAll('body > .modal-backdrop').forEach((el) => {
    el.setAttribute('data-page-modal', 'true');
  });
}

function updateActiveSidebarNav(pathname) {
  const sidebarEl = document.getElementById('app-sidebar');
  if (!sidebarEl) return;
  sidebarEl.querySelectorAll('a.nav-item').forEach((a) => {
    const linkPath = normalizePath(a.getAttribute('href'));
    a.classList.toggle('active', linkPath === pathname);
  });
  sidebarEl.classList.remove('open');
}

function ensureStylesheets(doc) {
  const existing = new Set(
    Array.from(document.head.querySelectorAll('link[rel="stylesheet"][href]')).map((el) =>
      normalizePath(el.getAttribute('href'))
    )
  );
  const promises = [];
  doc.head.querySelectorAll('link[rel="stylesheet"][href]').forEach((link) => {
    const href = link.getAttribute('href');
    const path = normalizePath(href);
    if (!path || existing.has(path)) return;
    existing.add(path);
    const clone = document.createElement('link');
    clone.rel = 'stylesheet';
    clone.href = href;
    promises.push(
      new Promise((resolve) => {
        const done = () => resolve();
        clone.addEventListener('load', done, { once: true });
        clone.addEventListener('error', done, { once: true });
        window.setTimeout(done, 1500);
      })
    );
    document.head.appendChild(clone);
  });
  return Promise.all(promises);
}

function ensureClassicScripts(doc) {
  const existing = new Set(
    Array.from(document.querySelectorAll('script[src]:not([type="module"])')).map((el) =>
      normalizePath(el.getAttribute('src'))
    )
  );
  const promises = [];
  doc.querySelectorAll('script[src]:not([type="module"])').forEach((scriptEl) => {
    const src = scriptEl.getAttribute('src');
    const path = normalizePath(src);
    if (!path || existing.has(path)) return;
    existing.add(path);
    const el = document.createElement('script');
    el.src = src;
    el.async = false;
    promises.push(
      new Promise((resolve) => {
        const done = () => resolve();
        el.addEventListener('load', done, { once: true });
        el.addEventListener('error', done, { once: true });
        window.setTimeout(done, 2500);
      })
    );
    document.head.appendChild(el);
  });
  return Promise.all(promises);
}

export function updateShellUser(updatedUser) {
  if (!updatedUser) return;
  cachedUser = { ...(cachedUser || {}), ...updatedUser };

  const topName = document.querySelector('.topbar .user-chip-name');
  if (topName && cachedUser.full_name) {
    topName.textContent = cachedUser.full_name;
  }

  const topRole = document.querySelector('.topbar .user-chip-role');
  if (topRole && cachedUser.role) {
    topRole.textContent = `${cachedUser.role}${cachedUser.flat_label ? ` • ${cachedUser.flat_label}` : ''}`;
  }

  const topAvatar = document.querySelector('.topbar .user-avatar');
  if (topAvatar) {
    const avatarSrc = safeUrl(cachedUser.avatar_url);
    if (avatarSrc) {
      topAvatar.innerHTML = `<img src="${escHtml(avatarSrc)}" alt="${escHtml(cachedUser.full_name || 'User')}" style="width:32px;height:32px;border-radius:50%;object-fit:cover;" />`;
    } else {
      const initials = (cachedUser.full_name || 'U')
        .split(/\s+/)
        .slice(0, 2)
        .map((w) => w[0]?.toUpperCase() || '')
        .join('');
      topAvatar.textContent = initials;
    }
  }
}

function renderShell(user) {
  if (shellRendered) return;
  shellRendered = true;
  markExistingModals();

  const navConfig = ROLE_NAV[user.role];
  const currentPath = window.location.pathname;

  const sidebarEl = document.getElementById('app-sidebar');
  if (sidebarEl) {
    const mainLinks = navConfig.main
      .map((item) => {
        const active = currentPath === item.href ? 'active' : '';
        return `
          <a href="${item.href}" class="nav-item ${active}">
            <span class="nav-item-left">
              ${ICONS[item.icon] || ''}
              <span>${escHtml(item.label)}</span>
            </span>
          </a>`;
      })
      .join('');

    const accountLinks = navConfig.account.length
      ? `<div class="sidebar-section-label">Account</div>` +
        navConfig.account
          .map((item) => {
            const active = currentPath === item.href ? 'active' : '';
            return `
              <a href="${item.href}" class="nav-item ${active}">
                <span class="nav-item-left">
                  ${ICONS[item.icon] || ''}
                  <span>${escHtml(item.label)}</span>
                </span>
              </a>`;
          })
          .join('')
      : '';

    sidebarEl.innerHTML = `
      <div>
        <div class="sidebar-brand-row">
          <a href="/pages/${escHtml(user.role)}/dashboard.html" class="sidebar-brand">
            <span class="sidebar-logo">S</span>
            <span>SocietyConnect</span>
          </a>
        </div>
        <div class="sidebar-section-label">${escHtml(user.role.toUpperCase())} PORTAL</div>
        <nav class="sidebar-nav">${mainLinks}</nav>
        ${accountLinks}
      </div>
      <div>
        <div class="sidebar-promo-card">
          <div class="sidebar-promo-icon">✦</div>
          <div class="sidebar-promo-title">${escHtml(navConfig.promo.title)}</div>
          <div class="sidebar-promo-desc">${escHtml(navConfig.promo.desc)}</div>
          <a href="${navConfig.promo.href}" class="sidebar-promo-btn">${escHtml(navConfig.promo.cta)}</a>
        </div>
        <button id="sidebar-logout-btn" class="nav-item" style="width:100%;border:none;background:transparent;cursor:pointer;margin-top:10px;color:#DC2626;">
          <span class="nav-item-left">
            <span>Sign Out</span>
          </span>
        </button>
      </div>
    `;
  }

  const topbarEl = document.getElementById('app-topbar');
  if (topbarEl) {
    const initials = (user.full_name || 'U')
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('');

    const avatarSrc = safeUrl(user.avatar_url);
    const avatarHtml = avatarSrc
      ? `<img src="${escHtml(avatarSrc)}" alt="${escHtml(user.full_name)}" style="width:32px;height:32px;border-radius:50%;object-fit:cover;" />`
      : escHtml(initials);

    topbarEl.innerHTML = `
      <div class="topbar-left">
        <button id="mobile-menu-toggle" class="mobile-menu-btn" aria-label="Toggle Menu">☰</button>
        <div class="search-box">
          <span style="color:#9CA3AF;">⌕</span>
          <input id="global-table-search" type="search" placeholder="Search table or records..." />
          <span class="search-kbd">⌘K</span>
        </div>
      </div>
      <div class="topbar-right">
        <div style="position:relative;">
          <button id="notif-bell-btn" class="icon-btn" title="Notifications">
            ${ICONS.bell}
            <span id="notif-unread-dot" class="notif-dot"></span>
          </button>
          <div id="notif-dropdown" class="notif-dropdown">
            <div class="notif-dd-head">
              <span>Notifications</span>
              <button id="notif-mark-all-btn" class="btn btn-sm btn-outline">Mark all read</button>
            </div>
            <div id="notif-dropdown-list">
              <div class="empty-state" style="padding:20px;">Loading...</div>
            </div>
          </div>
        </div>
        <div class="user-chip">
          <div class="user-avatar">${avatarHtml}</div>
          <div class="user-chip-meta">
            <span class="user-chip-name">${escHtml(user.full_name)}</span>
            <span class="user-chip-role">${escHtml(user.role)}${user.flat_label ? ` • ${escHtml(user.flat_label)}` : ''}</span>
          </div>
        </div>
        <button id="topbar-logout-btn" class="btn btn-sm btn-outline">Sign Out</button>
      </div>
    `;
  }

  if (globalListenersBound) return;
  globalListenersBound = true;

  // Bind mobile drawer
  const toggleBtn = document.getElementById('mobile-menu-toggle');
  if (toggleBtn && sidebarEl) {
    toggleBtn.addEventListener('click', () => {
      sidebarEl.classList.toggle('open');
    });
  }

  // Bind notification dropdown
  const bellBtn = document.getElementById('notif-bell-btn');
  const dropdown = document.getElementById('notif-dropdown');
  if (bellBtn && dropdown) {
    bellBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      dropdown.classList.toggle('open');
      refreshHeaderNotifications();
    });
    document.addEventListener('click', (e) => {
      if (!dropdown.contains(e.target) && e.target !== bellBtn) {
        dropdown.classList.remove('open');
      }
    });
  }

  const markAllBtn = document.getElementById('notif-mark-all-btn');
  if (markAllBtn) {
    markAllBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      markAllNotificationsRead();
    });
  }

  // Global search filter across visible table rows
  const searchInput = document.getElementById('global-table-search');
  if (searchInput) {
    document.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInput.focus();
      }
    });
    searchInput.addEventListener('input', () => {
      const q = searchInput.value.trim().toLowerCase();
      document.querySelectorAll('.data-table tbody tr').forEach((tr) => {
        const txt = tr.textContent.toLowerCase();
        tr.style.display = !q || txt.includes(q) ? '' : 'none';
      });
    });
  }

  // Bind logout buttons
  async function doLogout() {
    if (notifTimerId) {
      window.clearInterval(notifTimerId);
      notifTimerId = null;
    }
    cleanupActivePage();
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    window.location.href = '/login.html';
  }
  document.getElementById('sidebar-logout-btn')?.addEventListener('click', doLogout);
  document.getElementById('topbar-logout-btn')?.addEventListener('click', doLogout);

  // Intercept intra-role links so #app-sidebar and #app-topbar stay persistently mounted
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
      return;
    }
    const link = e.target.closest('a[href]');
    if (!link) return;
    if (link.hasAttribute('download')) return;
    const targetAttr = (link.getAttribute('target') || '').trim().toLowerCase();
    if (targetAttr && targetAttr !== '_self') return;

    const rawHref = link.getAttribute('href');
    if (
      !rawHref ||
      rawHref.startsWith('#') ||
      rawHref.startsWith('mailto:') ||
      rawHref.startsWith('tel:') ||
      rawHref.startsWith('javascript:')
    ) {
      return;
    }

    let url;
    try {
      url = new URL(link.href, window.location.origin);
    } catch {
      return;
    }
    if (url.origin !== window.location.origin) return;
    if (!cachedUser?.role) return;

    const rolePrefix = `/pages/${cachedUser.role}/`;
    if (!url.pathname.startsWith(rolePrefix) || !url.pathname.endsWith('.html')) return;

    e.preventDefault();
    if (url.pathname === window.location.pathname && url.search === window.location.search) {
      document.getElementById('app-sidebar')?.classList.remove('open');
      return;
    }
    navigateWithinShell(url.pathname + url.search + url.hash, { pushHistory: true });
  });

  window.addEventListener('popstate', () => {
    if (!cachedUser?.role) return;
    const rolePrefix = `/pages/${cachedUser.role}/`;
    if (window.location.pathname.startsWith(rolePrefix)) {
      navigateWithinShell(
        window.location.pathname + window.location.search + window.location.hash,
        { pushHistory: false }
      );
    } else {
      window.location.reload();
    }
  });
}

async function ensureAuthenticatedUser(expectedRole) {
  if (!cachedUser) {
    try {
      const { user } = await apiFetch('/api/auth/me');
      if (!user) {
        window.location.href = '/login.html';
        return null;
      }
      cachedUser = user;
    } catch {
      window.location.href = '/login.html';
      return null;
    }
  }
  if (expectedRole && cachedUser.role !== expectedRole) {
    showToast(`Redirecting to your ${cachedUser.role} dashboard`, 'info');
    window.location.href = `/pages/${cachedUser.role}/dashboard.html`;
    return null;
  }
  return cachedUser;
}

async function invokePageEntry(entry) {
  if (!entry || typeof entry.onMount !== 'function') return;
  const expectedRole =
    typeof entry.expectedRoleOrFn === 'function'
      ? entry.expectedRoleOrFn(document.body)
      : entry.expectedRoleOrFn;
  const user = await ensureAuthenticatedUser(expectedRole);
  if (!user) return;
  await entry.onMount(user, {
    setInterval: registerPageInterval,
    onCleanup: registerPageCleanup,
  });
}

async function navigateWithinShell(targetHref, { pushHistory = true } = {}) {
  const navToken = ++latestNavToken;
  const sidebarEl = document.getElementById('app-sidebar');
  const savedScrollTop = sidebarEl ? sidebarEl.scrollTop : 0;

  document.getElementById('notif-dropdown')?.classList.remove('open');

  let res;
  try {
    res = await fetch(targetHref, {
      credentials: 'same-origin',
      headers: { 'X-Requested-With': 'SocietyConnect-SPA' },
    });
  } catch {
    window.location.href = targetHref;
    return;
  }

  if (navToken !== latestNavToken) return;

  if (!res.ok) {
    window.location.href = targetHref;
    return;
  }

  const finalUrl = new URL(res.url || targetHref, window.location.origin);
  if (!finalUrl.pathname.startsWith(`/pages/${cachedUser.role}/`)) {
    window.location.href = res.url || targetHref;
    return;
  }

  const html = await res.text();
  if (navToken !== latestNavToken) return;

  const doc = new DOMParser().parseFromString(html, 'text/html');
  const nextMain =
    doc.querySelector('.app-shell main.page-content') || doc.querySelector('main.page-content');
  const nextModuleEl = doc.querySelector('script[type="module"][src*="/js/"]');
  if (!nextMain || !nextModuleEl) {
    window.location.href = targetHref;
    return;
  }

  await Promise.all([ensureStylesheets(doc), ensureClassicScripts(doc)]);
  if (navToken !== latestNavToken) return;

  cleanupActivePage();

  if (doc.title) {
    document.title = doc.title;
  }

  const nextDataPage = doc.body.getAttribute('data-page');
  if (nextDataPage !== null) {
    document.body.setAttribute('data-page', nextDataPage);
  } else {
    document.body.removeAttribute('data-page');
  }

  const nextDataRole = doc.body.getAttribute('data-role');
  if (nextDataRole !== null) {
    document.body.setAttribute('data-role', nextDataRole);
  } else {
    document.body.removeAttribute('data-role');
  }

  const currMain =
    document.querySelector('.app-shell main.page-content') || document.querySelector('main.page-content');
  if (!currMain) {
    window.location.href = targetHref;
    return;
  }

  const importedNodes = Array.from(nextMain.childNodes).map((node) =>
    document.importNode(node, true)
  );
  currMain.replaceChildren(...importedNodes);

  doc.querySelectorAll('body > .modal-backdrop').forEach((modalEl) => {
    const clone = document.importNode(modalEl, true);
    clone.setAttribute('data-page-modal', 'true');
    document.body.appendChild(clone);
  });

  const searchInput = document.getElementById('global-table-search');
  if (searchInput) searchInput.value = '';

  const pushTarget = finalUrl.pathname + finalUrl.search + finalUrl.hash;
  if (pushHistory) {
    window.history.pushState({ spa: true }, '', pushTarget);
  }

  updateActiveSidebarNav(finalUrl.pathname);
  window.scrollTo(0, 0);
  if (sidebarEl) sidebarEl.scrollTop = savedScrollTop;

  const modulePath = normalizePath(nextModuleEl.getAttribute('src'));
  if (!modulePath) {
    window.location.href = targetHref;
    return;
  }

  if (!pageRegistry.has(modulePath)) {
    loadingModulePath = modulePath;
    try {
      await import(modulePath);
    } finally {
      loadingModulePath = null;
    }
  }

  if (navToken !== latestNavToken) return;

  const entry = pageRegistry.get(modulePath);
  if (entry) {
    await invokePageEntry(entry);
  } else {
    window.location.href = targetHref;
  }

  if (sidebarEl) sidebarEl.scrollTop = savedScrollTop;
}

export function mountRolePage(expectedRoleOrFn, onMount) {
  const modulePath = detectCurrentScriptPath();
  const entry = { expectedRoleOrFn, onMount };
  if (modulePath) {
    pageRegistry.set(modulePath, entry);
  }

  // If imported dynamically via navigateWithinShell, caller invokes entry cleanly
  if (loadingModulePath) {
    return;
  }

  const start = async () => {
    const expectedRole =
      typeof expectedRoleOrFn === 'function' ? expectedRoleOrFn(document.body) : expectedRoleOrFn;
    const user = await ensureAuthenticatedUser(expectedRole);
    if (!user) return;
    if (!shellRendered) {
      renderShell(user);
      refreshHeaderNotifications();
      if (!notifTimerId) {
        notifTimerId = window.setInterval(refreshHeaderNotifications, 20000);
      }
    }
    await invokePageEntry(entry);
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
}

export async function initRolePage(expectedRole) {
  const user = await ensureAuthenticatedUser(expectedRole);
  if (!user) return null;
  if (!shellRendered) {
    renderShell(user);
    refreshHeaderNotifications();
    if (!notifTimerId) {
      notifTimerId = window.setInterval(refreshHeaderNotifications, 20000);
    }
  }
  return user;
}

