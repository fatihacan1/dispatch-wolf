// Local API and page for one Wolf node. Bound to 127.0.0.1; only the page itself may call it.
import { createPtt } from './ptt.js';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.ico': 'image/x-icon', '.webp': 'image/webp', '.mp3': 'audio/mpeg' };

export const HELP = `Wolf: peer-to-peer chat, calls and screen share between friends. No server, no accounts.
Each person runs Wolf; friends connect directly by friend code (Hyperswarm DHT, end-to-end encrypted).
Page: this address. The API is for the page; agents may read it and post messages when the user asks.

GET  /api/state                         me, friends, chats (DMs and groups) with channels and unread counts, calls
GET  /api/messages?channel=<id>&before=<ts>&limit=50
POST /api/messages {conv, channel, body, reply?, files?}   send a message (channel defaults to the chat's general channel)
POST /api/files?name=<n>&mime=<m>  (raw body) -> {hash,name,mime,size}; attach it to a message's files
GET  /api/files/<hash>                  a file (fetched from online friends if it is not here yet)
POST /api/friends {code}                send a friend request with a friend code (wolf-...)
`;

export function createHttp(wolf, { root, port = 3260, host = '127.0.0.1', log = () => {}, leaveGrace = 8000 }) {
  const origin = `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}`;
  const okOrigin = o => !o || o === origin || o === `http://localhost:${port}` || o === 'null';
  const tmpDir = path.join(wolf.dir, 'tmp');
  fs.mkdirSync(tmpDir, { recursive: true });
  const settings = () => ({ notify: true, sounds: true, ice: [], ...wolf.db.kv('settings') });

  const userRow = u => ({ id: u.id, name: u.name, avatar: u.avatar, status: wolf.online(u.id) ? (u.status || 'online') : 'offline', about: u.about || '', relation: u.relation, online: wolf.online(u.id), seen: u.seen });
  const message = m => {
    if (!m) return null;
    const reactions = {};
    for (const r of wolf.db.all('SELECT emoji, user FROM reactions WHERE msg=? AND active=1 ORDER BY ts', m.id)) (reactions[r.emoji] ||= []).push(r.user);
    return { id: m.id, conv: m.conv, channel: m.channel, author: m.author, body: m.body, reply: m.reply, files: m.files ? JSON.parse(m.files) : [], ts: m.ts, edited: m.edited || 0, deleted: !!m.deleted, reactions };
  };
  const convRow = c => {
    const members = wolf.db.all('SELECT user FROM members WHERE conv=? AND active=1', c.id).map(r => r.user);
    const channels = wolf.db.all('SELECT id, name, created FROM channels WHERE conv=? AND deleted=0 ORDER BY created, id', c.id).map(ch => {
      const read = wolf.db.get('SELECT ts FROM reads WHERE channel=?', ch.id)?.ts || 0;
      const unread = wolf.db.get('SELECT COUNT(*) AS n FROM messages WHERE channel=? AND ts>? AND author<>? AND deleted=0', ch.id, read, wolf.id).n;
      return { id: ch.id, name: ch.id === c.id ? 'general' : ch.name, unread };
    });
    const last = wolf.db.get('SELECT author, body, files, ts FROM messages WHERE conv=? AND deleted=0 ORDER BY ts DESC LIMIT 1', c.id);
    const other = c.kind === 'dm' ? members.find(u => u !== wolf.id) : null;
    return { id: c.id, kind: c.kind, name: c.name || '', owner: c.owner, other, members, channels, last: last ? { author: last.author, body: last.body, files: last.files ? JSON.parse(last.files).length : 0, ts: last.ts } : null, created: c.created };
  };
  const state = () => ({
    me: { id: wolf.id, code: wolf.code, ...wolf.profile() },
    users: wolf.db.all(`SELECT * FROM users WHERE id<>?`, wolf.id).map(userRow),
    convs: wolf.db.all('SELECT * FROM convs ORDER BY last DESC').filter(c => wolf.isMember(c.id, wolf.id)).map(convRow),
    voice: wolf.voiceState(),
    settings: settings(),
    pttGlobal: ptt.available,
    build: (() => { try { return Math.round(fs.statSync(path.join(root, 'index.html')).mtimeMs); } catch { return 0; } })(),
    peers: wolf.peers.size,
    callPage: holder?.page || null,
  });

  // ---------- live updates to the page ----------
  const clients = new Set();
  // Several pages can be open (Dispatch loads one per project tab). Exactly one of them holds my call:
  // { page, ws, conv }. Only it gets call signals and sets push to talk.
  let holder = null, leaveTimer = null;
  const tell = (ws, msg) => { if (ws?.readyState === 1) ws.send(JSON.stringify(msg)); };
  function release() {
    const h = holder; if (!h) return;
    holder = null; clearTimeout(leaveTimer); ptt.watch(null);
    wolf.setVoice(h.conv, null);
  }
  function onVoiceFromPage(ws, m) {
    const page = m.page || ws;
    const mine = !holder || holder.page === page;
    if (!m.state) { if (mine) { if (holder?.conv === m.conv) release(); else wolf.setVoice(m.conv, null); } return; }
    if (!mine && !m.claim) return tell(ws, { t: 'taken' });
    if (!wolf.isMember(m.conv, wolf.id)) return;
    if (!mine) { tell(holder.ws, { t: 'taken' }); ptt.watch(null); }
    holder = { page, ws, conv: m.conv }; clearTimeout(leaveTimer);
    wolf.setVoice(m.conv, m.state);
  }
  const push = msg => { const s = JSON.stringify(msg); for (const ws of clients) if (ws.readyState === 1) ws.send(s); };
  const ptt = createPtt(down => push({ t: 'ptt', down }));
  let changeTimer = null; const scopes = new Set();
  wolf.on('change', ({ scope }) => { scopes.add(scope); clearTimeout(changeTimer); changeTimer = setTimeout(() => { push({ t: 'change', scopes: [...scopes] }); scopes.clear(); }, 60); });
  wolf.on('event', ev => {
    if (['msg', 'msg.edit', 'msg.del', 'react'].includes(ev.type)) {
      const id = ev.type === 'msg' ? ev.id : ev.body.msg;
      const m = wolf.db.get('SELECT * FROM messages WHERE id=?', id);
      if (m) push({ t: 'msg', message: message(m), fresh: ev.type === 'msg' });
    }
    if (ev.type !== 'react') wolf.emit('change', { scope: 'convs' });
  });
  wolf.on('typing', t => push({ t: 'typing', ...t }));
  wolf.on('voice', v => push({ t: 'voice', voice: wolf.voiceState(), holder: holder?.page || null, ...v }));
  wolf.on('rtc', r => tell(holder?.ws, { t: 'rtc', ...r }));
  wolf.on('file', f => push({ t: 'file', ...f }));
  wolf.on('log', l => log(l));

  // ---------- routes ----------
  const routes = [];
  const route = (method, pattern, fn) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), fn });

  route('GET', '/help', () => ({ text: HELP }));
  route('GET', '/api/state', () => state());
  route('GET', '/api/messages', (_p, _b, url) => {
    const channel = url.searchParams.get('channel');
    const ch = wolf.db.get('SELECT conv FROM channels WHERE id=?', channel);
    if (!ch || !wolf.isMember(ch.conv, wolf.id)) throw status(404, 'No such channel.');
    const before = Number(url.searchParams.get('before')) || Number.MAX_SAFE_INTEGER;
    const limit = Math.min(200, Number(url.searchParams.get('limit')) || 60);
    const rows = wolf.db.all('SELECT * FROM messages WHERE channel=? AND ts<? ORDER BY ts DESC LIMIT ?', channel, before, limit).reverse();
    const replies = {};
    for (const r of rows) if (r.reply && !replies[r.reply]) { const x = wolf.db.get('SELECT * FROM messages WHERE id=?', r.reply); if (x) replies[r.reply] = message(x); }
    return { messages: rows.map(message), replies, more: rows.length === limit };
  });
  route('GET', '/api/message/:id', p => { const m = wolf.db.get('SELECT * FROM messages WHERE id=?', p.id); if (!m || !wolf.isMember(m.conv, wolf.id)) throw status(404, 'Not found'); return message(m); });
  route('POST', '/api/messages', (_p, b) => {
    const conv = b.conv;
    if (!wolf.isMember(conv, wolf.id)) throw status(404, 'No such chat.');
    const e = wolf.send(conv, { channel: b.channel, body: b.body, reply: b.reply, files: b.files });
    wolf.db.run('INSERT INTO reads (channel, ts) VALUES (?,?) ON CONFLICT(channel) DO UPDATE SET ts=MAX(ts, excluded.ts)', b.channel || conv, e.ts);
    return message(wolf.db.get('SELECT * FROM messages WHERE id=?', e.id));
  });
  route('PATCH', '/api/messages/:id', (p, b) => { const m = own(p.id); wolf.edit(m.conv, m.id, b.body); return { ok: true }; });
  route('DELETE', '/api/messages/:id', p => { const m = own(p.id); wolf.remove(m.conv, m.id); return { ok: true }; });
  route('POST', '/api/react', (_p, b) => { const m = wolf.db.get('SELECT conv FROM messages WHERE id=?', b.msg); if (!m) throw status(404, 'No such message.'); wolf.react(m.conv, b.msg, b.emoji, b.on); return { ok: true }; });
  route('POST', '/api/read', (_p, b) => { wolf.db.run('INSERT INTO reads (channel, ts) VALUES (?,?) ON CONFLICT(channel) DO UPDATE SET ts=MAX(ts, excluded.ts)', b.channel, Number(b.ts) || Date.now()); return { ok: true }; });
  route('POST', '/api/profile', (_p, b) => wolf.setProfile(b));
  route('POST', '/api/settings', (_p, b) => {
    const s = settings();
    if (typeof b.notify === 'boolean') s.notify = b.notify;
    if (typeof b.sounds === 'boolean') s.sounds = b.sounds;
    if (Array.isArray(b.ice)) s.ice = b.ice.filter(x => x && typeof x.urls === 'string' && /^(stun|turn|turns):/.test(x.urls)).slice(0, 4).map(x => ({ urls: x.urls, username: x.username ? String(x.username) : undefined, credential: x.credential ? String(x.credential) : undefined }));
    for (const k of ['mic', 'speaker', 'camera']) if (typeof b[k] === 'string') s[k] = b[k];
    for (const k of ['noise', 'echo', 'agc', 'ptt']) if (typeof b[k] === 'boolean') s[k] = b[k];
    if (typeof b.pttKey === 'string' && b.pttKey.length < 40) s.pttKey = b.pttKey;
    if (b.keys && typeof b.keys === 'object') {
      const keys = { ...(s.keys || {}) };
      for (const [k, v] of Object.entries(b.keys)) if (/^[a-z]{2,12}$/.test(k)) { if (v === null) delete keys[k]; else if (typeof v === 'string' && v.length <= 40) keys[k] = v; }
      s.keys = keys;
    }
    if (Number.isFinite(b.pttDelay)) s.pttDelay = Math.max(0, Math.min(1000, Math.round(b.pttDelay)));
    if (Number.isFinite(b.volume)) s.volume = Math.max(0, Math.min(2, b.volume));
    wolf.db.kv('settings', s);
    wolf.emit('change', { scope: 'settings' });
    return s;
  });
  route('POST', '/api/friends', (_p, b) => wolf.addFriend(b.code));
  route('POST', '/api/friends/:id/accept', p => { wolf.acceptFriend(p.id); return { ok: true }; });
  route('POST', '/api/friends/:id/decline', p => { wolf.declineFriend(p.id); return { ok: true }; });
  route('POST', '/api/friends/:id/block', p => { wolf.blockUser(p.id); return { ok: true }; });
  route('POST', '/api/friends/:id/unblock', p => { wolf.unblockUser(p.id); return { ok: true }; });
  route('DELETE', '/api/friends/:id', p => { wolf.removeFriend(p.id); return { ok: true }; });
  route('POST', '/api/dm/:id', p => { if (wolf.relation(p.id) !== 'friend') throw status(400, 'You can only message friends.'); return { conv: wolf.ensureDm(p.id) }; });
  route('POST', '/api/groups', (_p, b) => ({ conv: wolf.createGroup(b.name || '', b.members || []) }));
  route('POST', '/api/groups/:conv/add', (p, b) => { for (const u of [].concat(b.users || b.user)) wolf.addToGroup(p.conv, u); return { ok: true }; });
  route('POST', '/api/groups/:conv/leave', p => { wolf.leaveGroup(p.conv); return { ok: true }; });
  route('POST', '/api/groups/:conv/kick', (p, b) => { wolf.kick(p.conv, b.user); return { ok: true }; });
  route('POST', '/api/groups/:conv/rename', (p, b) => { wolf.renameGroup(p.conv, b.name); return { ok: true }; });
  route('POST', '/api/channels', (_p, b) => { if (!wolf.isMember(b.conv, wolf.id)) throw status(404, 'No such chat.'); return { id: wolf.createChannel(b.conv, b.name) }; });
  route('PATCH', '/api/channels/:id', (p, b) => { const c = chan(p.id); wolf.renameChannel(c.conv, p.id, b.name); return { ok: true }; });
  route('DELETE', '/api/channels/:id', p => { const c = chan(p.id); wolf.deleteChannel(c.conv, p.id); return { ok: true }; });
  route('POST', '/api/typing', (_p, b) => { wolf.typing(b.conv, b.channel); return { ok: true }; });

  function own(id) { const m = wolf.db.get('SELECT * FROM messages WHERE id=?', id); if (!m || m.author !== wolf.id) throw status(403, 'Only your own messages.'); return m; }
  function chan(id) { const c = wolf.db.get('SELECT conv FROM channels WHERE id=?', id); if (!c || !wolf.isMember(c.conv, wolf.id)) throw status(404, 'No such channel.'); if (id === c.conv) throw status(400, 'The general channel stays.'); return c; }

  // ---------- server ----------
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, origin);
    const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(type === 'application/json' ? JSON.stringify(body) : body); };
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD' && !okOrigin(req.headers.origin)) return send(403, { error: 'Cross-site request refused.' });
      if (url.pathname === '/api/files' && req.method === 'POST') return await upload(req, url, send);
      const fm = url.pathname.match(/^\/api\/files\/([0-9a-f]{64})$/);
      if (fm && req.method === 'GET') return await serveFile(req, res, fm[1], url);
      if (url.pathname === '/help') return send(200, HELP, 'text/plain; charset=utf-8');
      for (const r of routes) {
        if (r.method !== req.method) continue;
        const m = url.pathname.match(r.re); if (!m) continue;
        const body = ['POST', 'PATCH', 'PUT'].includes(req.method) ? await readJson(req) : {};
        return send(200, await r.fn(m.groups || {}, body, url));
      }
      if (url.pathname.startsWith('/api/')) return send(404, { error: 'Not found' });
      return staticFile(url.pathname, res);
    } catch (e) {
      send(e.status || 400, { error: e.message || String(e) });
    }
  });

  async function upload(req, url, send) {
    const tmp = path.join(tmpDir, crypto.randomBytes(8).toString('hex'));
    const out = fs.createWriteStream(tmp);
    let size = 0;
    await new Promise((res, rej) => {
      req.on('data', d => { size += d.length; if (size > 512 * 1024 * 1024) { req.destroy(); rej(status(413, 'File is too big (max 512 MB).')); } });
      req.pipe(out); out.on('finish', res); out.on('error', rej); req.on('error', rej);
    }).catch(e => { fs.rmSync(tmp, { force: true }); throw e; });
    const f = await wolf.saveFileFrom(tmp, url.searchParams.get('name') || 'file', url.searchParams.get('mime') || req.headers['content-type'] || 'application/octet-stream');
    send(200, f);
  }
  async function serveFile(req, res, hash, url) {
    if (!wolf.hasFile(hash)) await wolf.fetchFile(hash, url.searchParams.get('wait') === '0' ? 1 : 45000).catch(() => {});
    if (!wolf.hasFile(hash)) { res.writeHead(404, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ error: 'Nobody online has this file right now.' })); }
    const meta = wolf.db.get('SELECT name, mime FROM files WHERE hash=?', hash) || {};
    const file = wolf.filePath(hash);
    const size = fs.statSync(file).size;
    const headers = { 'Content-Type': safeMime(meta.mime), 'Cache-Control': 'private, max-age=31536000, immutable', 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff' };
    if (url.searchParams.get('download')) headers['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(meta.name || hash)}`;
    const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
    if (range) {
      const start = range[1] ? Number(range[1]) : 0, end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { ...headers, 'Content-Length': size });
    fs.createReadStream(file).pipe(res);
  }
  function staticFile(p, res) {
    const file = path.normalize(path.join(root, p === '/' ? 'index.html' : decodeURIComponent(p)));
    const target = file.startsWith(root) && fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(root, 'index.html');
    if (!fs.existsSync(target)) { res.writeHead(503, { 'Content-Type': 'text/plain' }); return res.end('Wolf page is not built. Run npm run build.'); }
    const ext = path.extname(target);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': target.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache' });
    fs.createReadStream(target).pipe(res);
  }

  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    if (new URL(req.url, origin).pathname !== '/ws' || !okOrigin(req.headers.origin)) return socket.destroy();
    wss.handleUpgrade(req, socket, head, ws => {
      clients.add(ws);
      ws.on('close', () => {
        clients.delete(ws);
        // The page holding the call is gone (closed, crashed): leave after a grace period unless it comes back.
        if (holder?.ws === ws) { holder.ws = null; ptt.watch(null); clearTimeout(leaveTimer); leaveTimer = setTimeout(release, leaveGrace); }
      });
      ws.on('message', raw => {
        let m; try { m = JSON.parse(raw); } catch { return; }
        if (m.t === 'voice') onVoiceFromPage(ws, m);
        else if (m.t === 'rtc') { if (holder?.ws === ws) wolf.signal(m.conv, m.to, m.data); }
        else if (m.t === 'typing') wolf.typing(m.conv, m.channel);
        else if (m.t === 'ptt') { if (holder?.ws === ws) ptt.watch(typeof m.key === 'string' ? m.key : null); }
        else if (m.t === 'call.cmd' && m.cmd === 'leave') { if (holder?.ws) tell(holder.ws, { t: 'call.cmd', cmd: 'leave' }); else release(); }
      });
      ws.send(JSON.stringify({ t: 'hello', id: wolf.id }));
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve({ server, port: server.address().port, close: () => new Promise(r => { clearTimeout(leaveTimer); holder = null; ptt.stop(); for (const ws of clients) ws.terminate(); server.close(r); }) }));
  });
}

function status(code, message) { const e = new Error(message); e.status = code; return e; }
function readJson(req) {
  return new Promise((resolve, reject) => {
    let s = ''; req.setEncoding('utf8');
    req.on('data', d => { s += d; if (s.length > 2e6) { req.destroy(); reject(status(413, 'Too large')); } });
    req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch { reject(status(400, 'Bad JSON')); } });
    req.on('error', reject);
  });
}
// Files from peers are only ever shown as media or downloaded, never run as a page.
function safeMime(m) { return /^(image\/(png|jpeg|gif|webp|avif)|video\/(mp4|webm|quicktime)|audio\/[\w.+-]+)$/.test(m || '') ? m : 'application/octet-stream'; }
