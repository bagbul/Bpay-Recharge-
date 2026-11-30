// D1-compatible adapter over node:sqlite for local runs and tests (same SQL engine family as D1).
import { DatabaseSync } from 'node:sqlite';
export function makeD1(file = ':memory:') {
  const db = new DatabaseSync(file);
  const check = (args) => { for (const a of args) if (a === undefined || typeof a === 'boolean' || (a !== null && typeof a === 'object')) throw new Error('D1_TYPE_ERROR: Type ' + typeof a + ' not supported'); };
  class Stmt {
    constructor(sql, args = []) { this.sql = sql; this.args = args; }
    bind(...a) { check(a); return new Stmt(this.sql, a); }
    _p() { return db.prepare(this.sql); }
    async first(col) { const r = this._p().get(...this.args); if (!r) return null; const o = { ...r }; return col ? o[col] : o; }
    async all() { return { results: this._p().all(...this.args).map((r) => ({ ...r })), success: true, meta: {} }; }
    async run() { const r = this._p().run(...this.args); return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; }
  }
  return {
    raw: db,
    prepare: (sql) => new Stmt(sql),
    async batch(stmts) { db.exec('BEGIN'); try { const out = []; for (const s of stmts) out.push(await s.run()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; } },
    async exec(sql) { db.exec(sql); },
  };
}
