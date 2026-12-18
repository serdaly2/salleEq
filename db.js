// SQLITE IN THE BROWSER (sql.js = SQLite compiled to WebAssembly, files in /vendor so it works offline).
// sql.js keeps the database in memory, so after every change we save the whole file
// (a Uint8Array) into IndexedDB. On the next launch we reload it.
import { SCHEMA_V1, MIGRATION_V2 } from './schema.js';
import { rows } from './logic.js';

let SQL, DB;                        // `initSqlJs` is a global created by vendor/sql-wasm.js (see index.html)
export const getDb = () => DB;

// --- tiny IndexedDB key-value store holding the database file ---
const idb = () => new Promise((res, rej) => {
  const r = indexedDB.open('salles-sqlite', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('files');
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
const idbGet = async () => { const d = await idb(); return new Promise((res, rej) => { const q = d.transaction('files').objectStore('files').get('main'); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); };
const idbSet = async bytes => { const d = await idb(); return new Promise((res, rej) => { const t = d.transaction('files', 'readwrite'); t.objectStore('files').put(bytes, 'main'); t.oncomplete = res; t.onerror = () => rej(t.error); }); };

// Version handling with PRAGMA user_version (SQLite's built-in schema version number).
function migrate() {
  const v = rows(DB, 'PRAGMA user_version')[0].user_version;
  if (v < 1) { DB.run(SCHEMA_V1); DB.run('PRAGMA user_version = 1'); }
  if (v < 2) { DB.run(MIGRATION_V2); DB.run('PRAGMA user_version = 2'); }
}

export async function initDb(seed) {
  SQL = await initSqlJs({ locateFile: f => 'vendor/' + f });
  const saved = await idbGet();
  DB = saved ? new SQL.Database(saved) : new SQL.Database();
  DB.run('PRAGMA foreign_keys = ON');                 // OFF by default in SQLite! Must be set each time.
  migrate();
  if (!rows(DB, 'SELECT COUNT(*) n FROM salles')[0].n) {     // first launch: load sample data
    // Parameterised inserts: values never get glued into the SQL text (no SQL injection).
    for (const [table, list] of Object.entries(seed)) for (const r of list) {
      const cols = Object.keys(r);
      DB.run(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(c => ':' + c).join(',')})`,
        Object.fromEntries(cols.map(c => [':' + c, r[c]])));
    }
    await persist();
  }
}

// export() closes & reopens the DB, which resets PRAGMAs => set foreign_keys again.
export async function persist() { const b = DB.export(); DB.run('PRAGMA foreign_keys = ON'); await idbSet(b); }

export function exportSqlite() {
  const b = DB.export(); DB.run('PRAGMA foreign_keys = ON');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([b], { type: 'application/x-sqlite3' }));
  a.download = 'salles.sqlite'; a.click();
}
export async function importSqlite(file) {
  let next;
  try {
    next = new SQL.Database(new Uint8Array(await file.arrayBuffer()));
    const required = ['salles', 'equipements', 'utilisateurs', 'reservations', 'reservation_equipement'];
    const found = rows(next,
      `SELECT name FROM sqlite_master WHERE type = 'table'`)
      .map(r => r.name);
    if (required.some(table => !found.includes(table)))
      throw new Error('Le fichier ne contient pas toutes les tables attendues.');
  } catch (error) {
    if (next) next.close();
    throw error;
  }
  next.run('PRAGMA foreign_keys = ON');
  const previous = DB;
  DB = next;
  try {
    migrate();
  } catch (error) {
    DB = previous;
    next.close();
    throw error;
  }
  await persist();
}
