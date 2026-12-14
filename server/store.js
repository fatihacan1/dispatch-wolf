// Local database. Every peer keeps its own copy of the chats it is part of;
// the signed events are the truth and the other tables are views built from them.
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, name TEXT, avatar TEXT, status TEXT DEFAULT 'online', about TEXT DEFAULT '',
  relation TEXT DEFAULT 'none', since INTEGER DEFAULT 0, seen INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY, conv TEXT NOT NULL, author TEXT NOT NULL, ts INTEGER NOT NULL,
  type TEXT NOT NULL, body TEXT NOT NULL, sig TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_conv ON events(conv, author);
CREATE INDEX IF NOT EXISTS events_target ON events(conv, type);
CREATE TABLE IF NOT EXISTS convs (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT DEFAULT '', name_ts INTEGER DEFAULT 0,
  owner TEXT, created INTEGER, last INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS members (conv TEXT, user TEXT, active INTEGER, ts INTEGER, PRIMARY KEY (conv, user));
CREATE TABLE IF NOT EXISTS channels (
  id TEXT PRIMARY KEY, conv TEXT NOT NULL, name TEXT, name_ts INTEGER DEFAULT 0, deleted INTEGER DEFAULT 0,
  created INTEGER, author TEXT
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY, conv TEXT NOT NULL, channel TEXT NOT NULL, author TEXT NOT NULL, body TEXT,
  reply TEXT, files TEXT, ts INTEGER, edited INTEGER DEFAULT 0, deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS messages_channel ON messages(channel, ts);
CREATE TABLE IF NOT EXISTS reactions (msg TEXT, user TEXT, emoji TEXT, active INTEGER, ts INTEGER, PRIMARY KEY (msg, user, emoji));
CREATE TABLE IF NOT EXISTS reads (channel TEXT PRIMARY KEY, ts INTEGER);
CREATE TABLE IF NOT EXISTS files (hash TEXT PRIMARY KEY, name TEXT, mime TEXT, size INTEGER, have INTEGER DEFAULT 0);
`;

export function openStore(file) {
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);
  const cache = new Map();
  const q = sql => { let s = cache.get(sql); if (!s) { s = db.prepare(sql); cache.set(sql, s); } return s; };
  const store = {
    db,
    get: (sql, ...a) => q(sql).get(...a),
    all: (sql, ...a) => q(sql).all(...a),
    run: (sql, ...a) => q(sql).run(...a),
    tx(fn) { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } },
    kv(k, v) {
      if (v === undefined) { const r = q('SELECT v FROM kv WHERE k=?').get(k); return r ? JSON.parse(r.v) : undefined; }
      q('INSERT INTO kv (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, JSON.stringify(v));
    },
    close() { db.close(); },
  };
  return store;
}
