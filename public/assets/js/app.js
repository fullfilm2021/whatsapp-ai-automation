/**
 * WhatsApp REST API Platform - Universal UI Engine
 * Toast Notifications, Modal Alerts, Theme Manager, Mobile Drawer & API Helper
 */

(function () {
  'use strict';

  // 0. Global Route & Immediate Authentication Guard
  const currentPath = window.location.pathname.toLowerCase().replace(/\/$/, '') || '/';
  const publicPages = [
    '/',
    '/landing',
    '/landing.html',
    '/login',
    '/login.html',
    '/register',
    '/register.html',
    '/installer',
    '/installer.html',
    '/api-docs',
    '/api-docs.html',
    '/changelog',
    '/changelog.html'
  ];
  const isPublicPage = publicPages.some(page => currentPath === page || currentPath.endsWith(page));

  const authToken = localStorage.getItem('jwt_token') || localStorage.getItem('token');

  // Block unauthorized direct access to protected dashboard/feature pages
  if (!isPublicPage && !authToken) {
    localStorage.removeItem('jwt_token');
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    localStorage.removeItem('api_key');
    localStorage.removeItem('apiKey');
    sessionStorage.clear();
    window.location.replace('/login');
    return;
  }

  // 1. Toast Notification System
  function ensureToastContainer() {
    let container = document.getElementById('toastContainer');
    if (!container) {
      container = document.createElement('div');
      container.id = 'toastContainer';
      document.body.appendChild(container);
    }
    return container;
  }

  const TOAST_ICONS = {
    success: 'fa-solid fa-circle-check',
    error: 'fa-solid fa-circle-exclamation',
    warning: 'fa-solid fa-triangle-exclamation',
    info: 'fa-solid fa-circle-info'
  };

  const TOAST_TITLES = {
    success: 'Success',
    error: 'Error',
    warning: 'Notice',
    info: 'Information'
  };

  window.showToast = function (type, message, title = null, duration = 4000) {
    const container = ensureToastContainer();
    const toastType = ['success', 'error', 'warning', 'info'].includes(type) ? type : 'info';
    const toastTitle = title || TOAST_TITLES[toastType];
    const iconClass = TOAST_ICONS[toastType];

    const toast = document.createElement('div');
    toast.className = `toast-item toast-${toastType}`;
    toast.innerHTML = `
      <i class="toast-icon ${iconClass}"></i>
      <div class="toast-body-text">
        <div class="toast-title">${escapeHtml(toastTitle)}</div>
        <div class="toast-msg">${escapeHtml(message || '')}</div>
      </div>
      <button type="button" class="toast-close" title="Dismiss">
        <i class="fa-solid fa-xmark"></i>
      </button>
    `;

    const closeBtn = toast.querySelector('.toast-close');
    let timer = null;

    function removeToast() {
      if (timer) clearTimeout(timer);
      toast.classList.add('toast-leave');
      setTimeout(() => {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
      }, 200);
    }

    closeBtn.addEventListener('click', removeToast);
    timer = setTimeout(removeToast, duration);

    container.appendChild(toast);
  };

  // 2. Custom Modal Alert & Confirm (Promise-based)
  function ensureAlertModal() {
    let modalEl = document.getElementById('universalAlertModal');
    if (!modalEl) {
      modalEl = document.createElement('div');
      modalEl.id = 'universalAlertModal';
      modalEl.className = 'modal fade';
      modalEl.tabIndex = -1;
      modalEl.innerHTML = `
        <div class="modal-dialog modal-dialog-centered" style="max-width: 400px;">
          <div class="modal-content text-center p-3">
            <div class="modal-body p-3">
              <div id="uAlertIcon" class="modal-alert-icon icon-info">
                <i class="fa-solid fa-circle-info"></i>
              </div>
              <h5 class="fw-bold mb-2 font-heading" id="uAlertTitle">Alert</h5>
              <p class="text-muted small mb-0" id="uAlertMessage">Message text goes here.</p>
            </div>
            <div class="modal-footer justify-content-center border-0 pt-0 gap-2" id="uAlertFooter">
              <button type="button" class="btn btn-sm btn-primary px-4" id="uAlertOkBtn">OK</button>
            </div>
          </div>
        </div>
      `;
      document.body.appendChild(modalEl);
    }
    return modalEl;
  }

  window.modalAlert = function (options) {
    return new Promise((resolve) => {
      const modalEl = ensureAlertModal();
      const opts = typeof options === 'string' ? { message: options } : (options || {});
      const title = opts.title || 'Notice';
      const message = opts.message || '';
      const type = opts.type || 'info';
      const okText = opts.okText || 'OK';

      const iconBox = document.getElementById('uAlertIcon');
      iconBox.className = `modal-alert-icon icon-${type}`;
      iconBox.innerHTML = `<i class="${TOAST_ICONS[type] || 'fa-solid fa-circle-info'}"></i>`;

      document.getElementById('uAlertTitle').innerText = title;
      document.getElementById('uAlertMessage').innerText = message;

      const footer = document.getElementById('uAlertFooter');
      footer.innerHTML = `<button type="button" class="btn btn-sm btn-primary px-4" id="uAlertOkBtn">${escapeHtml(okText)}</button>`;

      const modalInstance = new bootstrap.Modal(modalEl);
      const okBtn = document.getElementById('uAlertOkBtn');

      function handleOk() {
        okBtn.removeEventListener('click', handleOk);
        modalInstance.hide();
        resolve(true);
      }

      okBtn.addEventListener('click', handleOk);
      modalInstance.show();
    });
  };

  window.modalConfirm = function (options) {
    return new Promise((resolve) => {
      const modalEl = ensureAlertModal();
      const opts = typeof options === 'string' ? { message: options } : (options || {});
      const title = opts.title || 'Confirm Action';
      const message = opts.message || 'Are you sure you want to continue?';
      const type = opts.type || 'warning';
      const confirmText = opts.confirmText || 'Confirm';
      const cancelText = opts.cancelText || 'Cancel';
      const confirmBtnClass = opts.confirmBtnClass || (type === 'danger' ? 'btn-danger' : 'btn-primary');

      const iconBox = document.getElementById('uAlertIcon');
      iconBox.className = `modal-alert-icon icon-${type}`;
      iconBox.innerHTML = `<i class="${TOAST_ICONS[type] || 'fa-solid fa-triangle-exclamation'}"></i>`;

      document.getElementById('uAlertTitle').innerText = title;
      document.getElementById('uAlertMessage').innerText = message;

      const footer = document.getElementById('uAlertFooter');
      footer.innerHTML = `
        <button type="button" class="btn btn-sm btn-secondary px-3" id="uConfirmCancelBtn">${escapeHtml(cancelText)}</button>
        <button type="button" class="btn btn-sm ${confirmBtnClass} px-3" id="uConfirmOkBtn">${escapeHtml(confirmText)}</button>
      `;

      const modalInstance = new bootstrap.Modal(modalEl);
      const okBtn = document.getElementById('uConfirmOkBtn');
      const cancelBtn = document.getElementById('uConfirmCancelBtn');

      function handleOk() {
        cleanup();
        modalInstance.hide();
        resolve(true);
      }

      function handleCancel() {
        cleanup();
        modalInstance.hide();
        resolve(false);
      }

      function cleanup() {
        okBtn.removeEventListener('click', handleOk);
        cancelBtn.removeEventListener('click', handleCancel);
      }

      okBtn.addEventListener('click', handleOk);
      cancelBtn.addEventListener('click', handleCancel);
      modalInstance.show();
    });
  };

  // 3. Theme Manager
  window.toggleTheme = function () {
    const html = document.documentElement;
    const current = html.getAttribute('data-bs-theme') || 'dark';
    const next = current === 'dark' ? 'light' : 'dark';
    html.setAttribute('data-bs-theme', next);
    localStorage.setItem('wa_theme', next);

    const themeIcons = document.querySelectorAll('.theme-toggle-icon');
    themeIcons.forEach(icon => {
      icon.className = next === 'dark' ? 'fa-solid fa-sun theme-toggle-icon' : 'fa-solid fa-moon theme-toggle-icon';
    });
  };

  function initTheme() {
    const saved = localStorage.getItem('wa_theme') || 'dark';
    document.documentElement.setAttribute('data-bs-theme', saved);
    const themeIcons = document.querySelectorAll('.theme-toggle-icon');
    themeIcons.forEach(icon => {
      icon.className = saved === 'dark' ? 'fa-solid fa-sun theme-toggle-icon' : 'fa-solid fa-moon theme-toggle-icon';
    });
  }

  // 4. Mobile Drawer Navigation
  window.toggleMobileSidebar = function () {
    const sidebar = document.getElementById('mainSidebar') || document.querySelector('.sidebar');
    const backdrop = document.getElementById('sidebarBackdrop') || document.querySelector('.sidebar-backdrop');
    if (sidebar) sidebar.classList.toggle('show');
    if (backdrop) backdrop.classList.toggle('show');
  };

  // 5. Utility Form Validation & Loading
  window.validateForm = function (form) {
    if (!form.checkValidity()) {
      form.classList.add('was-validated');
      return false;
    }
    return true;
  };

  window.setButtonLoading = function (btn, isLoading, loadingText = 'Processing...') {
    if (!btn) return;
    if (isLoading) {
      btn.dataset.origHtml = btn.innerHTML;
      btn.disabled = true;
      const text = (loadingText || '').trim();
      btn.innerHTML = text 
        ? `<i class="fa-solid fa-circle-notch fa-spin me-1.5"></i> ${escapeHtml(text)}`
        : `<i class="fa-solid fa-circle-notch fa-spin"></i>`;
    } else {
      btn.disabled = false;
      if (btn.dataset.origHtml) {
        btn.innerHTML = btn.dataset.origHtml;
      }
    }
  };

  // 6. Universal API Request Client
  window.app = {
    getAuthToken() {
      return localStorage.getItem('jwt_token') || localStorage.getItem('token') || '';
    },
    getUser() {
      let user = null;
      try {
        user = JSON.parse(localStorage.getItem('user') || 'null');
      } catch (e) { }

      if (!user) {
        const token = this.getAuthToken();
        if (token && token.includes('.')) {
          try {
            const payload = JSON.parse(atob(token.split('.')[1]));
            user = { role: payload.role, username: payload.username, id: payload.id };
            localStorage.setItem('user', JSON.stringify(user));
          } catch (e) { }
        }
      }
      return user;
    },
    isAdmin() {
      const user = this.getUser();
      return Boolean(user && user.role === 'admin');
    },
    getAuthHeaders(extraHeaders = {}) {
      const token = this.getAuthToken();
      const headers = { ...extraHeaders };
      if (token) headers['Authorization'] = `Bearer ${token}`;
      return headers;
    },
    async apiRequest(endpoint, method = 'GET', body = null, extraHeaders = {}) {
      const url = endpoint.startsWith('/') ? `/api${endpoint}` : `/api/${endpoint}`;
      const isFormData = (typeof FormData !== 'undefined' && body instanceof FormData) || extraHeaders === true;
      const customHeaders = (typeof extraHeaders === 'object' && extraHeaders !== null) ? extraHeaders : {};
      const headers = this.getAuthHeaders(customHeaders);

      if (!isFormData) {
        if (!headers['Content-Type']) {
          headers['Content-Type'] = 'application/json';
        }
      } else {
        // When sending multipart/form-data with FormData, let browser set Content-Type with boundary automatically
        delete headers['Content-Type'];
      }

      const options = { method, headers };
      if (body && method !== 'GET' && method !== 'HEAD') {
        if (isFormData) {
          options.body = body;
        } else {
          options.body = typeof body === 'string' ? body : JSON.stringify(body);
        }
      }

      const res = await fetch(url, options);
      if (res.status === 401 && !isPublicPage) {
        localStorage.removeItem('jwt_token');
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        localStorage.removeItem('api_key');
        localStorage.removeItem('apiKey');
        sessionStorage.clear();
        window.location.replace('/v2/login');
        throw new Error('Session expired or unauthorized. Redirecting to login.');
      }

      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || json.message || `Request failed with status ${res.status}`);
      }
      return json;
    }
  };

  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }
  window.escapeHtml = escapeHtml;

  // 7. Real-Time Client WebSocket Engine
  function initWebSocket() {
    if (window.location.pathname.includes('login.html') || window.location.pathname.includes('register.html')) return;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const token = localStorage.getItem('jwt_token') || localStorage.getItem('token');
    const apiKey = localStorage.getItem('api_key') || localStorage.getItem('apiKey');
    const authQuery = token ? `?token=${encodeURIComponent(token)}` : (apiKey ? `?apiKey=${encodeURIComponent(apiKey)}` : '');
    const wsUrl = `${protocol}//${window.location.host}/ws${authQuery}`;
    try {
      const ws = new WebSocket(wsUrl);
      window.app.ws = ws;

      ws.onopen = () => {
        console.log('[WS] Connected to real-time events on /ws');
        if (token || apiKey) {
          try {
            ws.send(JSON.stringify({ action: 'auth', token: token || apiKey }));
          } catch (e) {}
        }
        if (typeof window.onWsConnected === 'function') {
          window.onWsConnected();
        }
      };

      ws.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data);
          const { event: ev, sessionId, data } = payload;
          const eventData = data || payload;

          if (ev === 'qr_update' && typeof window.onQrReceived === 'function') {
            window.onQrReceived(eventData);
          }
          if (ev === 'pairing_code' && typeof window.onPairingCodeReceived === 'function') {
            window.onPairingCodeReceived(eventData);
          }
          if (ev === 'connection_status' && typeof window.onStatusChanged === 'function') {
            window.onStatusChanged(eventData);
          }
          if (ev === 'job_broadcast_progress' && typeof window.onJobBroadcastProgress === 'function') {
            window.onJobBroadcastProgress(eventData);
          }
          if (ev === 'job_broadcast_completed' && typeof window.onJobBroadcastCompleted === 'function') {
            window.onJobBroadcastCompleted(eventData);
          }
          if (ev === 'new_chat_message' && typeof window.onNewChatMessage === 'function') {
            window.onNewChatMessage(eventData);
          }
          // Global event dispatch for any custom component listeners
          window.dispatchEvent(new CustomEvent('ws-message', { detail: payload }));
        } catch (e) { }
      };

      ws.onclose = () => {
        setTimeout(initWebSocket, 4000);
      };

      ws.onerror = () => {
        try { ws.close(); } catch (e) { }
      };
    } catch (e) {
      console.warn('[WS] WebSocket init skipped:', e.message);
    }
  }

  // 6. Material 3 (M3) Interactive Ripple Engine
  function initM3RippleEffect() {
    document.addEventListener('pointerdown', (e) => {
      const target = e.target.closest(
        '.btn, .nav-link, .btn-filter-pill, .m3-fab, .dropdown-item, .card-interactive, .page-link'
      );
      if (!target || target.disabled || target.classList.contains('disabled')) return;

      target.classList.add('m3-ripple-host');

      const rect = target.getBoundingClientRect();
      const diameter = Math.max(rect.width, rect.height) * 1.5;

      const ripple = document.createElement('span');
      ripple.className = 'm3-ripple-wave';
      ripple.style.width = `${diameter}px`;
      ripple.style.height = `${diameter}px`;
      ripple.style.left = `${e.clientX - rect.left}px`;
      ripple.style.top = `${e.clientY - rect.top}px`;

      target.appendChild(ripple);

      setTimeout(() => {
        if (ripple.parentNode) {
          ripple.parentNode.removeChild(ripple);
        }
      }, 650);
    }, { passive: true });
  }

  // Initialize on DOM ready
  document.addEventListener('DOMContentLoaded', () => {
    initTheme();
    initWebSocket();
    initM3RippleEffect();

    // Automatically rewrite any legacy /views/*.html links in anchors to clean root URLs
    document.querySelectorAll('a[href]').forEach(a => {
      const href = a.getAttribute('href');
      if (href && (href.startsWith('/views/') || href.includes('/views/'))) {
        let clean = href.replace(/\/views\//g, '/').replace(/([a-zA-Z0-9_-]+)\.html(\?|$)/, '$1$2');
        if (clean === '/landing' || clean === '/landing.html') clean = '/';
        a.setAttribute('href', clean);
      }
    });

    applyRoleBasedNavigation();

    // Auto-bind logout buttons
    const logoutBtns = document.querySelectorAll('#logoutBtn, .action-logout');
    logoutBtns.forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        localStorage.removeItem('jwt_token');
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        localStorage.removeItem('api_key');
        localStorage.removeItem('apiKey');
        sessionStorage.clear();
        window.location.replace('/v2/login');
      });
    });
  });

  const SAAS_NAV_SECTIONS = [
    {
      title: 'Operations',
      items: [
        { href: '/dashboard', icon: 'fa-solid fa-gauge-high', label: 'Dashboard' },
        { href: '/sessions', icon: 'fa-solid fa-mobile-screen', label: 'Sessions' },
        { href: '/sync-hub', icon: 'fa-solid fa-rotate text-success', label: 'Live Sync Hub' },
        { href: '/print-queue', icon: 'fa-solid fa-print text-warning', label: 'Print Queue', adminOnly: true }
      ]
    },
    {
      title: 'Communication',
      items: [
        { href: '/whatsapp-web', icon: 'fa-brands fa-whatsapp text-success', label: 'WhatsApp Web', adminOnly: true },
        { href: '/live-chat', icon: 'fa-solid fa-comments text-info', label: 'Live Chat' },
        { href: '/messages', icon: 'fa-solid fa-paper-plane', label: 'Messages' },
        { href: '/contacts', icon: 'fa-solid fa-address-book', label: 'Contacts' }
      ]
    },
    {
      title: 'Automation & AI',
      items: [
        { href: '/broadcast', icon: 'fa-solid fa-bullhorn', label: 'Broadcast' },
        { href: '/knowledge-base', icon: 'fa-solid fa-file-pdf text-danger', label: 'PDF Knowledge Base' },
        { href: '/chat-memory', icon: 'fa-solid fa-brain', label: 'Chat Memory', adminOnly: true },
        { href: '/ai-analytics', icon: 'fa-solid fa-chart-line text-info', label: 'AI Analytics', adminOnly: true },
        { href: '/reminders', icon: 'fa-solid fa-clock text-warning', label: 'Reminders' },
        { href: '/special-greetings', icon: 'fa-solid fa-gift text-warning', label: 'Special Greetings' },
        { href: '/office-alerts', icon: 'fa-solid fa-graduation-cap text-warning', label: 'Office Job Alerts', adminOnly: true, customClass: 'text-warning fw-semibold' }
      ]
    },
    {
      title: 'Developer & Tools',
      items: [
        { href: '/apikeys', icon: 'fa-solid fa-key', label: 'API Keys' },
        { href: '/webhooks', icon: 'fa-solid fa-bell', label: 'Webhooks' },
        { href: '/templates', icon: 'fa-solid fa-file-lines', label: 'Templates' },
        { href: '/ignored-numbers', icon: 'fa-solid fa-ban', label: 'Ignored Numbers' },
        { href: '/api-docs', icon: 'fa-solid fa-book-bookmark', label: 'API Docs' }
      ]
    },
    {
      title: 'Platform & System',
      items: [
        { href: '/users', icon: 'fa-solid fa-users-gear text-info', label: 'User Management', adminOnly: true, id: 'adminUsersLink', customClass: 'text-info fw-semibold' },
        { href: '/settings', icon: 'fa-solid fa-gear', label: 'Settings', adminOnly: true },
        { href: '/guide', icon: 'fa-solid fa-book-open text-info', label: 'User Guide', customClass: 'text-info fw-semibold' }
      ]
    }
  ];

  function renderSaaSNavigation(isAdmin) {
    const sidebarNav = document.querySelector('.sidebar-nav');
    if (!sidebarNav) return;

    const normalizedPath = currentPath.toLowerCase();

    let html = '';
    SAAS_NAV_SECTIONS.forEach(sec => {
      const visibleItems = sec.items.filter(item => !item.adminOnly || isAdmin);
      if (visibleItems.length === 0) return;

      html += `<div class="nav-section-title"><span>${escapeHtml(sec.title)}</span></div>`;
      visibleItems.forEach(item => {
        const itemHrefClean = item.href.toLowerCase();
        let isActive = false;
        if (itemHrefClean === '/dashboard') {
          isActive = normalizedPath === '/dashboard' || normalizedPath === '/' || normalizedPath === '';
        } else {
          isActive = normalizedPath === itemHrefClean || normalizedPath.startsWith(itemHrefClean + '/');
        }

        const activeClass = isActive ? ' active' : '';
        const extraClass = item.customClass ? ' ' + item.customClass : '';
        const idAttr = item.id ? ` id="${item.id}"` : '';

        html += `<a class="nav-link${extraClass}${activeClass}" href="${item.href}"${idAttr}><i class="${item.icon}"></i> ${escapeHtml(item.label)}</a>`;
      });
    });

    html += `<div class="nav-divider"></div>`;
    html += `<a class="nav-link text-danger" href="#" id="logoutBtn"><i class="fa-solid fa-right-from-bracket"></i> Logout</a>`;

    sidebarNav.innerHTML = html;

    // Auto-bind logout button
    const logoutBtn = document.getElementById('logoutBtn');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', (e) => {
        e.preventDefault();
        localStorage.removeItem('jwt_token');
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        localStorage.removeItem('api_key');
        localStorage.removeItem('apiKey');
        sessionStorage.clear();
        window.location.replace('/v2/login');
      });
    }
  }

  function applyRoleBasedNavigation() {
    let user = null;
    try {
      user = JSON.parse(localStorage.getItem('user') || 'null');
    } catch (e) { }

    // If no user object in localStorage, try decoding JWT token
    if (!user) {
      const token = localStorage.getItem('jwt_token');
      if (token) {
        try {
          const payload = JSON.parse(atob(token.split('.')[1]));
          user = { role: payload.role, username: payload.username, id: payload.id };
          localStorage.setItem('user', JSON.stringify(user));
        } catch (e) { }
      }
    }

    const isAdmin = Boolean(user && user.role === 'admin');

    // Build the clean, categorized SaaS navigation across all authenticated pages
    renderSaaSNavigation(isAdmin);

    if (!isAdmin) {
      // Hide Server Resources & Live Bandwidth monitor card
      document.querySelectorAll('#serverResourcesSection, .admin-only-card').forEach(el => el.remove());

      // If non-admin attempts to access protected page directly
      const adminOnlyPaths = [
        'users', 'office-alerts', 'settings', 'ai-analytics',
        'print-queue', 'chat-memory', 'whatsapp-web'
      ];
      if (adminOnlyPaths.some(p => currentPath === '/' + p || currentPath.includes('/' + p))) {
        window.location.href = '/dashboard';
      }
    }
  }

})();
