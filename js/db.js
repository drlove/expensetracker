// db.js — SQLite database layer with IndexedDB persistence
// Uses sql.js (SQLite compiled to WASM) so all data stays on-device.

(function (global) {
  'use strict';

  const IDB_NAME    = 'expensetracker-idb';
  const IDB_VERSION = 1;
  const STORE_NAME  = 'sqlite';
  const DB_KEY      = 'main';

  // CDN base for sql.js WASM file
  const SQLJS_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.10.2/';

  class ExpenseDB {
    constructor() {
      this.db  = null;
      this.SQL = null;
    }

    // ── Initialise ────────────────────────────────────────────────────────────
    async init() {
      this.SQL = await initSqlJs({
        locateFile: file => SQLJS_CDN + file,
      });

      const saved = await this._idbGet(DB_KEY);
      if (saved) {
        this.db = new this.SQL.Database(new Uint8Array(saved));
        // Run migrations in case schema changed
        this._migrate();
      } else {
        this.db = new this.SQL.Database();
        this._createSchema();
      }

      return this;
    }

    // ── Schema ────────────────────────────────────────────────────────────────
    _createSchema() {
      this.db.run(`
        PRAGMA journal_mode = WAL;

        CREATE TABLE IF NOT EXISTS expenses (
          id           INTEGER PRIMARY KEY AUTOINCREMENT,
          amount       REAL    NOT NULL,
          description  TEXT    DEFAULT '',
          category     TEXT    DEFAULT 'Other',
          merchant     TEXT    DEFAULT '',
          date         TEXT    NOT NULL,
          notes        TEXT    DEFAULT '',
          raw_ocr      TEXT    DEFAULT '',
          created_at   TEXT    DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_expenses_date     ON expenses(date);
        CREATE INDEX IF NOT EXISTS idx_expenses_category ON expenses(category);

        CREATE TABLE IF NOT EXISTS settings (
          key   TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );

        INSERT OR IGNORE INTO settings VALUES ('monthly_budget', '2000');
        INSERT OR IGNORE INTO settings VALUES ('currency',       'USD');
        INSERT OR IGNORE INTO settings VALUES ('currency_symbol','$');
      `);
      this._persist();
    }

    _migrate() {
      // Add raw_ocr column if it doesn't exist (migration from earlier schema)
      try {
        this.db.run(`ALTER TABLE expenses ADD COLUMN raw_ocr TEXT DEFAULT ''`);
        this._persist();
      } catch (_) { /* column already exists — ok */ }
    }

    // ── Persistence (IndexedDB) ───────────────────────────────────────────────
    _openIDB() {
      return new Promise((resolve, reject) => {
        const req = indexedDB.open(IDB_NAME, IDB_VERSION);
        req.onupgradeneeded = e => e.target.result.createObjectStore(STORE_NAME);
        req.onsuccess  = e => resolve(e.target.result);
        req.onerror    = e => reject(e.target.error);
      });
    }

    async _idbGet(key) {
      const idb = await this._openIDB();
      return new Promise((resolve, reject) => {
        const tx  = idb.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = e => resolve(e.target.result || null);
        req.onerror   = e => reject(e.target.error);
      });
    }

    async _idbPut(key, value) {
      const idb = await this._openIDB();
      return new Promise((resolve, reject) => {
        const tx  = idb.transaction(STORE_NAME, 'readwrite');
        const req = tx.objectStore(STORE_NAME).put(value, key);
        req.onsuccess = () => resolve();
        req.onerror   = e => reject(e.target.error);
      });
    }

    async _persist() {
      const buf = this.db.export();
      await this._idbPut(DB_KEY, buf.buffer.slice(0));
    }

    // ── Expenses CRUD ─────────────────────────────────────────────────────────
    async addExpense({ amount, description = '', category = 'Other', merchant = '',
                       date, notes = '', rawOcr = '' }) {
      if (!amount || isNaN(amount)) throw new Error('Invalid amount');
      if (!date) throw new Error('Date is required');

      this.db.run(
        `INSERT INTO expenses (amount, description, category, merchant, date, notes, raw_ocr)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [Number(amount), description, category, merchant, date, notes, rawOcr]
      );

      const rows = this.db.exec('SELECT last_insert_rowid() AS id');
      const id   = rows[0].values[0][0];
      await this._persist();
      return id;
    }

    async deleteExpense(id) {
      this.db.run('DELETE FROM expenses WHERE id = ?', [id]);
      await this._persist();
    }

    async updateExpense(id, fields) {
      const allowed = ['amount','description','category','merchant','date','notes'];
      const pairs   = Object.keys(fields)
        .filter(k => allowed.includes(k))
        .map(k => `${k} = ?`);
      if (!pairs.length) return;

      const vals = Object.keys(fields)
        .filter(k => allowed.includes(k))
        .map(k => fields[k]);

      this.db.run(
        `UPDATE expenses SET ${pairs.join(', ')} WHERE id = ?`,
        [...vals, id]
      );
      await this._persist();
    }

    // ── Queries ───────────────────────────────────────────────────────────────
    getExpenses({ limit = 200, offset = 0, category = null, search = null, month = null } = {}) {
      const conds  = [];
      const params = [];

      if (category && category !== 'All') {
        conds.push('category = ?');
        params.push(category);
      }
      if (search) {
        conds.push('(description LIKE ? OR merchant LIKE ? OR notes LIKE ?)');
        params.push(`%${search}%`, `%${search}%`, `%${search}%`);
      }
      if (month) {
        conds.push("strftime('%Y-%m', date) = ?");
        params.push(month);
      }

      const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
      const sql   = `SELECT * FROM expenses ${where}
                     ORDER BY date DESC, created_at DESC
                     LIMIT ? OFFSET ?`;

      return this._exec(sql, [...params, limit, offset]);
    }

    getExpense(id) {
      const rows = this._exec('SELECT * FROM expenses WHERE id = ?', [id]);
      return rows[0] || null;
    }

    getMonthlyStats(month) {
      return this._exec(
        `SELECT category,
                ROUND(SUM(amount), 2) AS total,
                COUNT(*)              AS count
         FROM   expenses
         WHERE  strftime('%Y-%m', date) = ?
         GROUP  BY category
         ORDER  BY total DESC`,
        [month]
      );
    }

    getMonthlyTotal(month) {
      const rows = this._exec(
        `SELECT ROUND(COALESCE(SUM(amount), 0), 2) AS total
         FROM   expenses
         WHERE  strftime('%Y-%m', date) = ?`,
        [month]
      );
      return rows[0]?.total ?? 0;
    }

    getDailyTotals(month) {
      return this._exec(
        `SELECT strftime('%d', date) AS day,
                ROUND(SUM(amount), 2) AS total
         FROM   expenses
         WHERE  strftime('%Y-%m', date) = ?
         GROUP  BY day
         ORDER  BY day`,
        [month]
      );
    }

    getRecentExpenses(n = 5) {
      return this._exec(
        `SELECT * FROM expenses ORDER BY date DESC, created_at DESC LIMIT ?`,
        [n]
      );
    }

    // ── Settings ──────────────────────────────────────────────────────────────
    getSetting(key) {
      const rows = this._exec('SELECT value FROM settings WHERE key = ?', [key]);
      return rows[0]?.value ?? null;
    }

    async setSetting(key, value) {
      this.db.run(
        'INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)',
        [key, String(value)]
      );
      await this._persist();
    }

    // ── Export ────────────────────────────────────────────────────────────────
    exportCSV() {
      const rows    = this.getExpenses({ limit: 999999 });
      const headers = ['ID','Date','Merchant','Description','Category','Amount','Notes'];
      const lines   = [
        headers.join(','),
        ...rows.map(r =>
          [r.id, r.date, r.merchant, r.description, r.category, r.amount, r.notes]
            .map(v => `"${String(v ?? '').replace(/"/g, '""')}"`)
            .join(',')
        ),
      ];
      return lines.join('\r\n');
    }

    exportJSON() {
      return JSON.stringify(this.getExpenses({ limit: 999999 }), null, 2);
    }

    // ── Internal helper ───────────────────────────────────────────────────────
    _exec(sql, params = []) {
      const result = this.db.exec(sql, params);
      if (!result.length) return [];
      const { columns, values } = result[0];
      return values.map(row =>
        Object.fromEntries(columns.map((col, i) => [col, row[i]]))
      );
    }
  }

  global.ExpenseDB = ExpenseDB;
})(window);
