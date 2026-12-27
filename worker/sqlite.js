// Stands in for node:sqlite when the app is bundled for Cloudflare (see "alias" in
// wrangler.jsonc). It offers the small part of DatabaseSync that api.js, seed.js and
// maintenance.js use, on top of a Durable Object's own SQLite storage.
const bytes = row => {
  // Durable Objects return BLOBs as ArrayBuffer; node:sqlite returns Uint8Array.
  for (const k in row) if (row[k] instanceof ArrayBuffer) row[k] = new Uint8Array(row[k])
  return row
}

export class DatabaseSync {
  constructor(storage) {
    this.storage = storage
    this.sql = storage.sql
  }
  // Durable Objects refuse BEGIN/COMMIT as SQL. This rolls back if fn throws.
  transactionSync(fn) { return this.storage.transactionSync(fn) }
  exec(text) {
    // Journalling and locking are managed by the platform, so these two are refused.
    this.sql.exec(text.replace(/PRAGMA\s+(journal_mode|busy_timeout)\s*=\s*\w+\s*;/gi,''))
  }
  prepare(text) {
    // Named parameters (:me) are not supported, so they become positional ones.
    const names = []
    const positional = text.replace(/:([a-z]\w*)/gi,(_,name)=>{ names.push(name); return '?' })
    const query = args => {
      if (!names.length) return this.sql.exec(text,...args)
      return this.sql.exec(positional,...names.map(n=>{
        if (!Object.hasOwn(args[0],n)) throw new Error('Missing SQL parameter :'+n)
        return args[0][n]
      }))
    }
    return {
      all:(...args)=>query(args).toArray().map(bytes),
      get:(...args)=>{ const row = query(args).toArray()[0]; return row && bytes(row) },
      run:(...args)=>{
        query(args).toArray()
        return this.sql.exec('SELECT changes() AS changes, last_insert_rowid() AS lastInsertRowid').one()
      }
    }
  }
}
