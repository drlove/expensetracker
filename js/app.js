// app.js — Main application logic

(function () {
  'use strict';

  const CATEGORIES = [
    'Food & Drink', 'Transport', 'Shopping', 'Health',
    'Entertainment', 'Housing', 'Utilities', 'Other',
  ];

  const CURRENCIES = [
    { code: 'USD', symbol: '$',  name: 'US Dollar' },
    { code: 'EUR', symbol: '€',  name: 'Euro' },
    { code: 'GBP', symbol: '£',  name: 'British Pound' },
    { code: 'JPY', symbol: '¥',  name: 'Japanese Yen' },
    { code: 'CAD', symbol: 'CA$', name: 'Canadian Dollar' },
    { code: 'AUD', symbol: 'A$', name: 'Australian Dollar' },
    { code: 'INR', symbol: '₹',  name: 'Indian Rupee' },
    { code: 'PHP', symbol: '₱',  name: 'Philippine Peso' },
    { code: 'SGD', symbol: 'S$', name: 'Singapore Dollar' },
    { code: 'MXN', symbol: 'MX$', name: 'Mexican Peso' },
  ];

  // ── State ──────────────────────────────────────────────────────────────────
  const state = {
    db:           null,
    activeTab:    'dashboard',
    dashMonth:    monthISO(new Date()),
    history:      { search: '', category: 'All', month: monthISO(new Date()) },
    scanStream:   null,
    addPrefill:   null,
  };

  // ── Boot ───────────────────────────────────────────────────────────────────
  async function init() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }

    try {
      state.db = await new ExpenseDB().init();
    } catch (err) {
      $('loading-text').textContent = 'Failed to load: ' + err.message;
      return;
    }

    $('loading-screen').hidden = true;
    $('app').hidden = false;

    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    const initialTab = new URLSearchParams(location.search).get('tab') || 'dashboard';
    switchTab(initialTab);
  }

  // ── Routing ────────────────────────────────────────────────────────────────
  function switchTab(tab) {
    if (tab !== 'scan' && state.scanStream) {
      ReceiptScanner.stopCamera(state.scanStream);
      state.scanStream = null;
    }

    document.querySelectorAll('.tab-panel').forEach(p => { p.hidden = true; });
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));

    const panel = $('tab-' + tab);
    if (panel) panel.hidden = false;
    const btn = document.querySelector(`[data-tab="${tab}"]`);
    if (btn) btn.classList.add('active');

    state.activeTab = tab;
    ({ dashboard: renderDashboard, add: renderAdd, scan: renderScan,
       history: renderHistory, settings: renderSettings })[tab]?.();
  }

  // ── Dashboard ──────────────────────────────────────────────────────────────
  function renderDashboard() {
    const m       = state.dashMonth;
    const db      = state.db;
    const total   = db.getMonthlyTotal(m);
    const budget  = parseFloat(db.getSetting('monthly_budget')) || 2000;
    const symbol  = db.getSetting('currency_symbol') || '$';
    const stats   = db.getMonthlyStats(m);
    const recent  = db.getRecentExpenses(5);
    const daily   = db.getDailyTotals(m);

    const pct       = total > 0 ? Math.min((total / budget) * 100, 100) : 0;
    const remaining = budget - total;
    const barClass  = pct >= 90 ? 'danger' : pct >= 70 ? 'warn' : '';
    const label     = new Date(m + '-15').toLocaleString('default', { month: 'long', year: 'numeric' });

    $('dash-content').innerHTML = `
      <div class="dash-header">
        <button class="month-nav" id="prev-mo">&#8249;</button>
        <h2 class="month-title">${label}</h2>
        <button class="month-nav" id="next-mo">&#8250;</button>
      </div>

      <div class="card">
        <div class="budget-amounts">
          <div class="budget-col">
            <div class="amount-label">Spent</div>
            <div class="amount-big">${symbol}${fmt(total)}</div>
          </div>
          <div class="budget-divider"></div>
          <div class="budget-col">
            <div class="amount-label">${remaining >= 0 ? 'Remaining' : 'Over budget'}</div>
            <div class="amount-big ${remaining < 0 ? 'over' : ''}">${symbol}${fmt(Math.abs(remaining))}</div>
          </div>
          <div class="budget-divider"></div>
          <div class="budget-col">
            <div class="amount-label">Budget</div>
            <div class="amount-big muted">${symbol}${fmt(budget)}</div>
          </div>
        </div>
        <div class="budget-bar-track">
          <div class="budget-bar-fill ${barClass}" style="width:${pct.toFixed(1)}%"></div>
        </div>
        <div class="budget-pct">${pct.toFixed(0)}% used</div>
      </div>

      ${daily.length >= 2 ? `
      <div class="card">
        <div class="card-title">Daily spending</div>
        ${buildSparkline(daily, symbol)}
      </div>` : ''}

      ${stats.length ? `
      <div class="card">
        <div class="card-title">By category</div>
        <div class="category-list">
          ${stats.map(s => `
            <div class="cat-row">
              <span class="cat-name">${esc(s.category)}</span>
              <div class="cat-bar-track">
                <div class="cat-bar-fill" style="width:${Math.min((s.total / total) * 100, 100).toFixed(1)}%"></div>
              </div>
              <span class="cat-amount">${symbol}${fmt(s.total)}</span>
            </div>`).join('')}
        </div>
      </div>` : ''}

      <div class="card">
        <div class="card-title">Recent expenses</div>
        ${recent.length ? `
          <div class="expense-list">${recent.map(e => expenseRow(e, symbol)).join('')}</div>
          <button class="link-btn" id="view-all-btn">View all history →</button>
        ` : `<p class="empty-msg">No expenses recorded yet.<br>Tap ➕ to add one.</p>`}
      </div>
    `;

    $('prev-mo').addEventListener('click', () => {
      state.dashMonth = shiftMonth(state.dashMonth, -1);
      renderDashboard();
    });
    $('next-mo').addEventListener('click', () => {
      state.dashMonth = shiftMonth(state.dashMonth, 1);
      renderDashboard();
    });
    $('view-all-btn')?.addEventListener('click', () => switchTab('history'));
  }

  function buildSparkline(daily, symbol) {
    const W = 300, H = 60, padX = 6, padY = 6;
    const vals = daily.map(d => d.total);
    const max  = Math.max(...vals, 1);
    const step = daily.length > 1 ? (W - padX * 2) / (daily.length - 1) : 0;

    const points = daily.map((d, i) => {
      const x = padX + i * step;
      const y = H - padY - (d.total / max) * (H - padY * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');

    const dots = daily.map((d, i) => {
      const x = padX + i * step;
      const y = H - padY - (d.total / max) * (H - padY * 2);
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3"
        fill="var(--accent)" title="Day ${d.day}: ${symbol}${fmt(d.total)}"/>`;
    }).join('');

    // Filled area under the line
    const first = `${padX},${(H - padY - (vals[0] / max) * (H - padY * 2)).toFixed(1)}`;
    const last  = `${(padX + (daily.length - 1) * step).toFixed(1)},${(H - padY - (vals[vals.length - 1] / max) * (H - padY * 2)).toFixed(1)}`;
    const areaPoints = `${first} ${points} ${last} ${(padX + (daily.length - 1) * step).toFixed(1)},${H - padY} ${padX},${H - padY}`;

    return `<svg class="sparkline" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
      <defs>
        <linearGradient id="sg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.25"/>
          <stop offset="100%" stop-color="var(--accent)" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <polygon points="${areaPoints}" fill="url(#sg)"/>
      <polyline points="${points}" fill="none" stroke="var(--accent)"
        stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      ${dots}
    </svg>`;
  }

  // ── Add Expense ─────────────────────────────────────────────────────────────
  function renderAdd() {
    const prefill = state.addPrefill || {};
    state.addPrefill = null;

    const symbol = state.db.getSetting('currency_symbol') || '$';
    const today  = new Date().toISOString().split('T')[0];

    $('add-content').innerHTML = `
      <form id="add-form" class="expense-form" novalidate>
        <div class="form-group amount-group">
          <span class="currency-symbol">${esc(symbol)}</span>
          <input type="number" id="f-amount" class="amount-input"
            placeholder="0.00" step="0.01" min="0.01" inputmode="decimal"
            value="${esc(prefill.amount ?? '')}" required>
        </div>

        <div class="form-group">
          <label for="f-merchant">Merchant</label>
          <input type="text" id="f-merchant" placeholder="Store or restaurant"
            value="${esc(prefill.merchant || '')}">
        </div>

        <div class="form-group">
          <label for="f-description">Description</label>
          <input type="text" id="f-description" placeholder="What was this for?"
            value="${esc(prefill.description || '')}">
        </div>

        <div class="form-group">
          <label for="f-category">Category</label>
          <select id="f-category">
            ${CATEGORIES.map(c =>
              `<option value="${c}"${(prefill.category || 'Other') === c ? ' selected' : ''}>${c}</option>`
            ).join('')}
          </select>
        </div>

        <div class="form-group">
          <label for="f-date">Date</label>
          <input type="date" id="f-date" value="${prefill.date || today}" required>
        </div>

        <div class="form-group">
          <label for="f-notes">Notes</label>
          <textarea id="f-notes" rows="3" placeholder="Optional…">${esc(prefill.notes || '')}</textarea>
        </div>

        ${prefill.rawOcr ? `
          <details class="ocr-details">
            <summary>Raw OCR text</summary>
            <pre class="ocr-raw">${esc(prefill.rawOcr)}</pre>
          </details>` : ''}

        <button type="submit" class="btn btn-primary btn-block">Save Expense</button>
      </form>
    `;

    $('add-form').addEventListener('submit', async e => {
      e.preventDefault();
      const amount = parseFloat($('f-amount').value);
      if (!amount || amount <= 0) { toast('Enter a valid amount', 'error'); return; }

      const btn = e.target.querySelector('[type=submit]');
      btn.disabled = true;
      btn.textContent = 'Saving…';

      try {
        await state.db.addExpense({
          amount,
          merchant:    $('f-merchant').value.trim(),
          description: $('f-description').value.trim(),
          category:    $('f-category').value,
          date:        $('f-date').value,
          notes:       $('f-notes').value.trim(),
          rawOcr:      prefill.rawOcr || '',
        });
        toast('Expense saved!');
        switchTab('dashboard');
      } catch (err) {
        toast(err.message, 'error');
        btn.disabled = false;
        btn.textContent = 'Save Expense';
      }
    });
  }

  // ── Scanner ─────────────────────────────────────────────────────────────────
  function renderScan() {
    $('scan-content').innerHTML = `
      <div class="scan-modes">
        <button class="btn btn-outline active-mode" id="mode-camera">📷 Camera</button>
        <button class="btn btn-outline" id="mode-file">🖼 Upload</button>
      </div>

      <div id="camera-view">
        <div class="viewfinder">
          <video id="scan-video" autoplay playsinline muted></video>
          <div class="viewfinder-corners"></div>
        </div>
        <button class="btn btn-primary btn-block" id="capture-btn">Capture Receipt</button>
      </div>

      <div id="file-view" hidden>
        <label class="file-drop" id="file-drop">
          <span class="file-drop-icon">🧾</span>
          <span>Tap to choose a photo or upload</span>
          <input type="file" id="file-input" accept="image/*" hidden>
        </label>
        <img id="preview-img" class="preview-img" hidden alt="Receipt preview">
      </div>

      <div id="ocr-progress" hidden>
        <div class="progress-label">Recognising text… <span id="ocr-pct">0</span>%</div>
        <div class="progress-track">
          <div class="progress-fill" id="ocr-bar" style="width:0%"></div>
        </div>
      </div>
    `;

    $('mode-camera').addEventListener('click', () => {
      $('camera-view').hidden = false;
      $('file-view').hidden   = true;
      $('mode-camera').classList.add('active-mode');
      $('mode-file').classList.remove('active-mode');
      startCameraIfNeeded();
    });

    $('mode-file').addEventListener('click', () => {
      $('file-view').hidden   = false;
      $('camera-view').hidden = true;
      $('mode-file').classList.add('active-mode');
      $('mode-camera').classList.remove('active-mode');
      if (state.scanStream) {
        ReceiptScanner.stopCamera(state.scanStream);
        state.scanStream = null;
      }
    });

    $('capture-btn').addEventListener('click', async () => {
      const dataUrl = ReceiptScanner.captureFrame($('scan-video'));
      await runOCR(dataUrl);
    });

    $('file-drop').addEventListener('click', () => $('file-input').click());
    $('file-input').addEventListener('change', async e => {
      const file = e.target.files[0];
      if (!file) return;
      const url = URL.createObjectURL(file);
      $('preview-img').src = url;
      $('preview-img').hidden = false;
      await runOCR(url);
    });

    startCameraIfNeeded();
  }

  async function startCameraIfNeeded() {
    if (state.scanStream) return;
    const video = $('scan-video');
    if (!video) return;
    try {
      state.scanStream = await ReceiptScanner.startCamera(video);
    } catch (err) {
      $('camera-view').innerHTML =
        `<p class="error-msg">Camera unavailable.<br>${esc(err.message)}</p>`;
    }
  }

  async function runOCR(imageSource) {
    const prog = $('ocr-progress');
    prog.hidden = false;

    try {
      const { text } = await ReceiptScanner.recogniseImage(imageSource, pct => {
        $('ocr-pct').textContent = pct;
        $('ocr-bar').style.width = pct + '%';
      });

      prog.hidden = true;
      const parsed = ReceiptScanner.parseReceiptText(text);

      state.addPrefill = parsed;
      switchTab('add');

      if (!parsed.amount) {
        toast('No amount detected — fill in manually', 'warn');
      } else {
        toast('Receipt scanned! Review and save.');
      }
    } catch (err) {
      prog.hidden = true;
      toast('OCR failed: ' + err.message, 'error');
    }
  }

  // ── History ─────────────────────────────────────────────────────────────────
  function renderHistory() {
    $('history-content').innerHTML = `
      <div class="history-filters">
        <input type="search" id="hist-search" placeholder="Search expenses…"
          value="${esc(state.history.search)}">
        <div class="filter-row">
          <input type="month" id="hist-month" value="${state.history.month}">
          <select id="hist-cat">
            <option value="All">All categories</option>
            ${CATEGORIES.map(c =>
              `<option value="${c}"${state.history.category === c ? ' selected' : ''}>${c}</option>`
            ).join('')}
          </select>
        </div>
      </div>
      <div id="hist-list"></div>
    `;

    const refresh = () => {
      const symbol = state.db.getSetting('currency_symbol') || '$';
      const rows   = state.db.getExpenses({
        search:   state.history.search || null,
        category: state.history.category,
        month:    state.history.month,
        limit:    500,
      });

      const el = $('hist-list');
      if (!rows.length) {
        el.innerHTML = '<p class="empty-msg">No expenses found.</p>';
        return;
      }

      el.innerHTML = `<div class="expense-list">${rows.map(e => expenseRow(e, symbol, true)).join('')}</div>`;

      el.querySelectorAll('.delete-btn').forEach(btn => {
        btn.addEventListener('click', async () => {
          if (!confirm('Delete this expense?')) return;
          await state.db.deleteExpense(parseInt(btn.dataset.id));
          toast('Deleted.');
          refresh();
        });
      });
    };

    $('hist-search').addEventListener('input', e => { state.history.search = e.target.value; refresh(); });
    $('hist-month').addEventListener('change', e => { state.history.month = e.target.value; refresh(); });
    $('hist-cat').addEventListener('change', e => { state.history.category = e.target.value; refresh(); });

    refresh();
  }

  // ── Settings ─────────────────────────────────────────────────────────────────
  function renderSettings() {
    const budget   = state.db.getSetting('monthly_budget') || '2000';
    const currency = state.db.getSetting('currency') || 'USD';

    $('settings-content').innerHTML = `
      <div class="card">
        <div class="card-title">Budget</div>
        <div class="form-group">
          <label for="s-budget">Monthly budget</label>
          <input type="number" id="s-budget" value="${esc(budget)}" min="1" step="1" inputmode="decimal">
        </div>
        <button class="btn btn-primary" id="save-budget">Save budget</button>
      </div>

      <div class="card">
        <div class="card-title">Currency</div>
        <div class="form-group">
          <label for="s-currency">Display currency</label>
          <select id="s-currency">
            ${CURRENCIES.map(c =>
              `<option value="${c.code}" data-symbol="${c.symbol}"${currency === c.code ? ' selected' : ''}>${c.name} (${c.symbol})</option>`
            ).join('')}
          </select>
        </div>
        <button class="btn btn-primary" id="save-currency">Save currency</button>
      </div>

      <div class="card">
        <div class="card-title">Export data</div>
        <div class="btn-row">
          <button class="btn btn-outline" id="export-csv">Export CSV</button>
          <button class="btn btn-outline" id="export-json">Export JSON</button>
        </div>
      </div>

      <div class="card danger-zone">
        <div class="card-title danger">Danger zone</div>
        <p class="muted-text">Permanently deletes all expense history. This cannot be undone.</p>
        <button class="btn btn-danger" id="clear-data">Clear all data</button>
      </div>

      <p class="version-info">ExpenseTracker · sql.js + Tesseract.js · All data stored on-device</p>
    `;

    $('save-budget').addEventListener('click', async () => {
      const val = parseFloat($('s-budget').value);
      if (!val || val <= 0) { toast('Enter a valid budget amount', 'error'); return; }
      await state.db.setSetting('monthly_budget', val);
      toast('Budget saved!');
    });

    $('save-currency').addEventListener('click', async () => {
      const sel = $('s-currency');
      const opt = sel.options[sel.selectedIndex];
      await state.db.setSetting('currency', sel.value);
      await state.db.setSetting('currency_symbol', opt.dataset.symbol);
      toast('Currency saved!');
    });

    $('export-csv').addEventListener('click', () =>
      download(state.db.exportCSV(), 'expenses.csv', 'text/csv'));

    $('export-json').addEventListener('click', () =>
      download(state.db.exportJSON(), 'expenses.json', 'application/json'));

    $('clear-data').addEventListener('click', async () => {
      if (!confirm('Delete ALL expenses? This cannot be undone.')) return;
      if (!confirm('Last chance — are you sure?')) return;
      state.db.db.run('DELETE FROM expenses');
      await state.db._persist();
      toast('All data cleared.');
      state.dashMonth = monthISO(new Date());
      switchTab('dashboard');
    });
  }

  // ── Shared helpers ──────────────────────────────────────────────────────────
  function expenseRow(e, symbol, showDelete = false) {
    const name = esc(e.merchant || e.description || 'Unnamed');
    return `
      <div class="expense-row">
        <div class="expense-meta">
          <span class="expense-merchant">${name}</span>
          <span class="tag">${esc(e.category)}</span>
        </div>
        <div class="expense-bottom">
          <span class="expense-date">${fmtDate(e.date)}</span>
          ${e.notes ? `<span class="expense-notes">${esc(e.notes.slice(0, 50))}</span>` : ''}
        </div>
        <div class="expense-right">
          <span class="expense-amount">${symbol}${fmt(e.amount)}</span>
          ${showDelete
            ? `<button class="delete-btn" data-id="${e.id}" aria-label="Delete expense">✕</button>`
            : ''}
        </div>
      </div>`;
  }

  function fmt(n) {
    return Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function fmtDate(iso) {
    if (!iso) return '';
    return new Date(iso + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }

  function monthISO(d) {
    return d.toISOString().slice(0, 7);
  }

  function shiftMonth(m, delta) {
    const [y, mo] = m.split('-').map(Number);
    return monthISO(new Date(y, mo - 1 + delta, 1));
  }

  function $(id) { return document.getElementById(id); }

  function download(content, filename, type) {
    const a   = document.createElement('a');
    a.href    = URL.createObjectURL(new Blob([content], { type }));
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }

  let _toastContainer = null;
  function toast(msg, type = 'success') {
    if (!_toastContainer) {
      _toastContainer = document.createElement('div');
      _toastContainer.id = 'toast-container';
      document.body.appendChild(_toastContainer);
    }
    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    el.textContent = msg;
    _toastContainer.appendChild(el);
    requestAnimationFrame(() => { requestAnimationFrame(() => el.classList.add('show')); });
    setTimeout(() => {
      el.classList.remove('show');
      setTimeout(() => el.remove(), 300);
    }, 3200);
  }

  // ── Start ───────────────────────────────────────────────────────────────────
  document.addEventListener('DOMContentLoaded', init);
})();
