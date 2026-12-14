// Wolf node: identity, friends, peer connections, signed chat events, sync and file transfer.
// There is no server. Every user runs one node; friends find each other on the public
// Hyperswarm DHT by public key (it punches through NAT) and talk over an encrypted Noise stream.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import Hyperswarm from 'hyperswarm';
import hcrypto from 'hypercore-crypto';
import { openStore } from './store.js';
import { encodeJson, encodeBinary, decoder } from './wire.js';

export const PROTOCOL = 1;
const CHUNK = 64 * 1024;
const AUTO_FETCH_MAX = 32 * 1024 * 1024;
const MAX_FILE = 512 * 1024 * 1024;
const GROUP_TYPES = new Set(['group.create', 'group.add', 'group.leave', 'group.kick']);

export const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');
const rid = () => crypto.randomBytes(9).toString('base64url');
const isKey = s => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
const clip = (s, n) => String(s ?? '').slice(0, n);

// A friend code is just the public key, in a form that survives chat apps.
export const encodeCode = hex => 'wolf-' + Buffer.from(hex, 'hex').toString('base64url');
export function decodeCode(code) {
  const s = String(code || '').trim().replace(/^.*wolf-/, '').replace(/[^A-Za-z0-9_-]/g, '');
  if (isKey(s.toLowerCase())) return s.toLowerCase();
  const hex = Buffer.from(s, 'base64url').toString('hex');
  return hex.length === 64 ? hex : null;
}
export const dmId = (a, b) => 'd' + sha256([a, b].sort().join(':')).slice(0, 31);

export class Wolf extends EventEmitter {
  constructor({ dir, bootstrap, name, voiceGrace = 30000 } = {}) {
    super();
    this.voiceGrace = voiceGrace;
    this.lost = new Map();        // user id -> timer: connection gone, still shown in their call for a moment
    this.dir = dir;
    fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
    this.db = openStore(path.join(dir, 'wolf.db'));
    let seed = this.db.kv('seed');
    if (!seed) { seed = crypto.randomBytes(32).toString('hex'); this.db.kv('seed', seed); }
    this.keyPair = hcrypto.keyPair(Buffer.from(seed, 'hex'));
    this.id = this.keyPair.publicKey.toString('hex');
    this.code = encodeCode(this.id);
    if (!this.db.kv('profile')) this.db.kv('profile', { name: name || 'Someone', avatar: null, status: 'online', about: '' });
    this.bootstrap = bootstrap;
    this.peers = new Map();       // user id -> { socket, send, sendBin }
    this.voice = new Map();       // conv -> Map(user -> state)
    this.waiting = new Map();     // file hash -> [resolve]
    this.incoming = new Map();    // file hash -> { fd, tmp, got, size, from }
    this.lastTs = 0;
  }

  // ---------- lifecycle ----------
  async start() {
    this.swarm = new Hyperswarm({ keyPair: this.keyPair, bootstrap: this.bootstrap, firewall: key => this.firewall(key.toString('hex')) });
    this.swarm.on('connection', (socket, info) => this.onConnection(socket, info));
    await this.swarm.listen();
    for (const id of this.contacts()) this.swarm.joinPeer(Buffer.from(id, 'hex'));
    return this;
  }
  async stop() {
    try { await this.swarm?.destroy(); } catch {}
    for (const t of this.lost.values()) clearTimeout(t);
    this.lost.clear();
    for (const f of this.incoming.values()) { try { fs.closeSync(f.fd); fs.rmSync(f.tmp, { force: true }); } catch {} }
    this.db.close();
  }

  // People this node keeps a connection to: friends, requests sent, and everyone in a shared group.
  contacts() {
    const ids = new Set(this.db.all(`SELECT id FROM users WHERE relation IN ('friend','out')`).map(r => r.id));
    for (const r of this.db.all(`SELECT DISTINCT m.user FROM members m JOIN convs c ON c.id=m.conv WHERE c.kind='group' AND m.conv IN (SELECT conv FROM members WHERE user=? AND active=1)`, this.id)) ids.add(r.user);
    ids.delete(this.id);
    return ids;
  }
  firewall(id) { return this.db.get('SELECT relation FROM users WHERE id=?', id)?.relation === 'blocked'; }
  connect(id) { if (isKey(id) && id !== this.id) this.swarm?.joinPeer(Buffer.from(id, 'hex')); }
  refreshPeers() {
    const want = this.contacts();
    for (const id of want) this.connect(id);
    for (const [id, p] of this.peers) if (!want.has(id) && this.relation(id) === 'none' && !p.pending) p.socket.destroy();
  }

  // ---------- profile & relations ----------
  profile() { return this.db.kv('profile'); }
  setProfile(patch) {
    const p = { ...this.profile() };
    if (patch.name !== undefined) p.name = clip(patch.name, 32).trim() || p.name;
    if (patch.avatar !== undefined) p.avatar = patch.avatar && /^[0-9a-f]{64}$/.test(patch.avatar) ? patch.avatar : null;
    if (patch.status !== undefined && ['online', 'idle', 'dnd', 'invisible'].includes(patch.status)) p.status = patch.status;
    if (patch.about !== undefined) p.about = clip(patch.about, 190);
    this.db.kv('profile', p);
    this.broadcast({ t: 'profile', profile: this.publicProfile() });
    this.emit('change', { scope: 'me' });
    return p;
  }
  publicProfile() { const p = this.profile(); return { name: p.name, avatar: p.avatar, status: p.status === 'invisible' ? 'offline' : p.status, about: p.about }; }
  relation(id) { return this.db.get('SELECT relation FROM users WHERE id=?', id)?.relation || 'none'; }
  ensureUser(id, profile) {
    this.db.run(`INSERT INTO users (id, name, since) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING`, id, clip(profile?.name || 'Unknown', 32), Date.now());
    if (profile) this.db.run('UPDATE users SET name=?, avatar=?, status=?, about=? WHERE id=?', clip(profile.name, 32) || 'Unknown', /^[0-9a-f]{64}$/.test(profile.avatar || '') ? profile.avatar : null, clip(profile.status, 12), clip(profile.about, 190), id);
  }
  setRelation(id, rel) {
    this.ensureUser(id);
    const before = this.relation(id);
    this.db.run('UPDATE users SET relation=?, since=? WHERE id=?', rel, Date.now(), id);
    if (rel === 'friend' && before !== 'friend') this.ensureDm(id);
    this.peers.get(id)?.send({ t: 'rel', rel: wireRel(rel) });
    if (rel === 'blocked') { this.peers.get(id)?.socket.destroy(); this.dropVoice(id); }
    this.refreshPeers();
    this.emit('change', { scope: 'friends' });
  }
  addFriend(code) {
    const id = decodeCode(code);
    if (!id) throw new Error('That is not a Wolf friend code.');
    if (id === this.id) throw new Error('That is your own code.');
    const rel = this.relation(id);
    if (rel === 'friend') return { id, rel };
    this.setRelation(id, rel === 'in' ? 'friend' : 'out');
    this.connect(id);
    return { id, rel: this.relation(id) };
  }
  acceptFriend(id) { if (this.relation(id) === 'in') this.setRelation(id, 'friend'); }
  declineFriend(id) { this.setRelation(id, 'declined'); }
  removeFriend(id) { this.setRelation(id, 'none'); }
  blockUser(id) { this.setRelation(id, 'blocked'); }
  unblockUser(id) { this.setRelation(id, 'none'); }
  // Both sides tell each other how they see the friendship; this settles it.
  reconcile(id, theirs) {
    const mine = this.relation(id);
    let next = mine;
    if (mine === 'out' && (theirs === 'out' || theirs === 'friend')) next = 'friend';
    else if ((mine === 'none' || mine === 'in') && theirs === 'out') next = 'in';
    else if (mine === 'friend' && theirs === 'none') next = 'none';
    else if (mine === 'in' && theirs === 'none') next = 'none';
    if (next !== mine) this.setRelation(id, next);
  }

  // ---------- peer connections ----------
  onConnection(socket, info) {
    const id = info.publicKey.toString('hex');
    if (this.firewall(id)) return socket.destroy();
    const old = this.peers.get(id);
    if (old) old.socket.destroy();
    const send = msg => { if (!socket.destroyed) socket.write(encodeJson(msg)); };
    const sendBin = (h, b) => socket.destroyed ? true : socket.write(encodeBinary(h, b));
    const peer = { id, socket, send, sendBin };
    this.peers.set(id, peer);
    socket.setKeepAlive?.(5000);
    const feed = decoder((msg, bytes) => {
      try { this.onMessage(peer, msg, bytes); } catch (e) { this.emit('log', `peer ${id.slice(0, 8)}: ${e.message}`); }
    });
    socket.on('data', chunk => { try { feed(chunk); } catch (e) { socket.destroy(e); } });
    socket.on('error', () => {});
    socket.on('close', () => {
      if (this.peers.get(id) !== peer) return;
      this.peers.delete(id);
      this.db.run('UPDATE users SET seen=? WHERE id=?', Date.now(), id);
      // A short drop must not throw them out of the call: they stay listed unless they are not back in time.
      clearTimeout(this.lost.get(id));
      if ([...this.voice.values()].some(m => m.has(id))) this.lost.set(id, setTimeout(() => this.dropVoice(id), this.voiceGrace));
      for (const [hash, f] of this.incoming) if (f.from === id) this.abortIncoming(hash);
      this.emit('change', { scope: 'presence', user: id });
    });
    send({ t: 'hello', v: PROTOCOL, profile: this.publicProfile(), rel: wireRel(this.relation(id)) });
  }

  onMessage(peer, msg, bytes) {
    const id = peer.id;
    if (msg.t === 'hello') {
      peer.hello = true;
      const known = this.db.get('SELECT id FROM users WHERE id=?', id);
      const shares = this.sharedConvs(id).length > 0;
      // A stranger may only knock with a friend request; otherwise the door stays shut.
      if (!known && msg.rel !== 'out' && !shares) return peer.socket.destroy();
      this.ensureUser(id, msg.profile);
      if (this.relation(id) === 'declined' && msg.rel === 'out') { /* stay quiet */ } else this.reconcile(id, msg.rel);
      this.sendSummary(peer);
      // Tell them where I am and where I am not, so nothing stale survives a reconnect.
      clearTimeout(this.lost.get(id)); this.lost.delete(id);
      for (const conv of this.sharedConvs(id)) peer.send({ t: 'voice', conv, state: this.voice.get(conv)?.get(this.id) || null });
      this.emit('change', { scope: 'presence', user: id });
      return;
    }
    if (!peer.hello) return;
    switch (msg.t) {
      case 'rel': this.reconcile(id, msg.rel); break;
      case 'profile': this.ensureUser(id, msg.profile); this.emit('change', { scope: 'users', user: id }); break;
      case 'sum': this.onSummary(peer, msg); break;
      case 'ids': this.onIds(peer, msg); break;
      case 'want': this.onWant(peer, msg); break;
      case 'need': if (this.isMember(msg.conv, id)) this.sendIds(peer, msg.conv); break;
      case 'ev': for (const e of [].concat(msg.events || [])) this.receive(e, id); break;
      case 'typing': if (this.isMember(msg.conv, id)) this.emit('typing', { conv: msg.conv, channel: msg.channel, user: id }); break;
      case 'voice': this.onVoice(id, msg); break;
      case 'rtc': if (this.isMember(msg.conv, id)) this.emit('rtc', { conv: msg.conv, from: id, data: msg.data }); break;
      case 'file.want': this.serveFile(peer, msg.hash); break;
      case 'file.none': { const f = this.incoming.get(msg.hash); if (f?.from === id) this.abortIncoming(msg.hash); break; }
      case 'file.data': this.onFileData(peer, msg, bytes); break;
    }
  }
  broadcast(msg, filter = () => true) { for (const p of this.peers.values()) if (p.hello && filter(p.id)) p.send(msg); }
  online(id) { return !!this.peers.get(id)?.hello; }

  // ---------- events ----------
  nextTs() { this.lastTs = Math.max(Date.now(), this.lastTs + 1); return this.lastTs; }
  sign(conv, type, body) {
    const e = { id: rid(), conv, author: this.id, ts: this.nextTs(), type, b: JSON.stringify(body) };
    e.sig = hcrypto.sign(Buffer.from(eventBytes(e)), this.keyPair.secretKey).toString('hex');
    return e;
  }
  // Make an event, keep it, and hand it to everyone in the chat who is online.
  publish(conv, type, body, extraTo = []) {
    const e = this.sign(conv, type, body);
    if (!this.receive(e, null)) throw new Error('Not allowed in this chat.');
    for (const to of extraTo) this.peers.get(to)?.send({ t: 'ev', events: [e] });
    return e;
  }
  verify(e) {
    if (!e || !isKey(e.author) || typeof e.b !== 'string' || typeof e.sig !== 'string' || e.b.length > 64000) return false;
    if (typeof e.id !== 'string' || e.id.length > 40 || typeof e.conv !== 'string' || e.conv.length > 40 || !Number.isFinite(e.ts)) return false;
    try { return hcrypto.verify(Buffer.from(eventBytes(e)), Buffer.from(e.sig, 'hex'), Buffer.from(e.author, 'hex')); } catch { return false; }
  }
  // Store a signed event once, apply it, pass it on. Returns false if it was refused.
  receive(e, from) {
    if (this.db.get('SELECT 1 AS x FROM events WHERE id=?', e?.id)) return true;
    if (!this.verify(e)) return false;
    let body; try { body = JSON.parse(e.b); } catch { return false; }
    const known = this.db.get('SELECT kind FROM convs WHERE id=?', e.conv);
    if (!known) {
      // An unknown chat: a group someone put us in, or a DM with a friend.
      if (e.conv.startsWith('d')) {
        const other = e.author === this.id ? null : e.author;
        if (!other || dmId(this.id, other) !== e.conv || this.relation(other) !== 'friend') return false;
        this.ensureDm(other);
      } else if (!e.conv.startsWith('g')) return false;
    }
    if (from && known?.kind === 'dm' && !this.isMember(e.conv, from)) return false;
    this.db.run('INSERT INTO events (id, conv, author, ts, type, body, sig) VALUES (?,?,?,?,?,?,?)', e.id, e.conv, e.author, e.ts, e.type, e.b, e.sig);
    if (e.author === this.id) this.lastTs = Math.max(this.lastTs, e.ts);
    const conv = this.db.get('SELECT * FROM convs WHERE id=?', e.conv);
    if (GROUP_TYPES.has(e.type) || !conv) this.rebuild(e.conv);
    else this.apply(e, body);
    // Gossip: pass the event to the chat's other members we are connected to.
    for (const p of this.peers.values()) if (p.hello && p.id !== from && this.isMember(e.conv, p.id)) p.send({ t: 'ev', events: [this.wire(e)] });
    // A newcomer was added: give them the whole history.
    if (e.type === 'group.add' && e.author === this.id && this.peers.get(body.user)) this.sendIds(this.peers.get(body.user), e.conv);
    if (from && !conv) this.peers.get(from)?.send({ t: 'need', conv: e.conv });
    if (GROUP_TYPES.has(e.type)) this.refreshPeers();
    this.emit('event', { conv: e.conv, type: e.type, id: e.id, author: e.author, body, ts: e.ts });
    return true;
  }
  wire(e) { return { id: e.id, conv: e.conv, author: e.author, ts: e.ts, type: e.type, b: e.b ?? e.body, sig: e.sig }; }

  isMember(conv, user) { return !!this.db.get('SELECT 1 AS x FROM members WHERE conv=? AND user=? AND active=1', conv, user); }
  everMember(conv, user) { return !!this.db.get('SELECT 1 AS x FROM members WHERE conv=? AND user=?', conv, user); }

  // Apply one event to the views. Order does not matter: every field is last-writer-wins.
  apply(e, body) {
    const conv = this.db.get('SELECT * FROM convs WHERE id=?', e.conv);
    if (!conv) return;
    const member = conv.kind === 'dm' ? this.isMember(e.conv, e.author) : this.everMember(e.conv, e.author);
    const db = this.db;
    switch (e.type) {
      case 'group.create': {
        if (conv.owner && conv.owner !== e.author) return;
        db.run('UPDATE convs SET owner=?, created=?, name=CASE WHEN name_ts<? THEN ? ELSE name END, name_ts=MAX(name_ts,?) WHERE id=?', e.author, e.ts, e.ts, clip(body.name, 64), e.ts, e.conv);
        for (const u of [e.author, ...[].concat(body.members || [])].filter(isKey)) setMember(db, e.conv, u, 1, e.ts);
        break;
      }
      case 'group.add': if (this.isMemberAt(e.conv, e.author) && isKey(body.user)) setMember(db, e.conv, body.user, 1, e.ts); if (body.profile && isKey(body.user)) this.ensureUser(body.user, body.profile.name ? { ...body.profile, status: 'offline' } : null); break;
      case 'group.leave': setMember(db, e.conv, e.author, 0, e.ts); break;
      case 'group.kick': if (conv.owner === e.author && isKey(body.user) && body.user !== e.author) setMember(db, e.conv, body.user, 0, e.ts); break;
      case 'group.rename': if (member) db.run('UPDATE convs SET name=?, name_ts=? WHERE id=? AND name_ts<?', clip(body.name, 64), e.ts, e.conv, e.ts); break;
      case 'channel.create': if (member && typeof body.id === 'string') db.run('INSERT INTO channels (id, conv, name, name_ts, created, author) VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING', clip(body.id, 40), e.conv, cleanChannel(body.name), e.ts, e.ts, e.author); break;
      case 'channel.rename': if (member) db.run('UPDATE channels SET name=?, name_ts=? WHERE id=? AND conv=? AND name_ts<?', cleanChannel(body.name), e.ts, body.id, e.conv, e.ts); break;
      case 'channel.delete': if (member && body.id !== e.conv) db.run('UPDATE channels SET deleted=1 WHERE id=? AND conv=?', body.id, e.conv); break;
      case 'msg': {
        if (!member) return;
        const files = sanitizeFiles(body.files);
        db.run('INSERT INTO messages (id, conv, channel, author, body, reply, files, ts) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING',
          e.id, e.conv, clip(body.channel || e.conv, 40), e.author, clip(body.body, 4000), body.reply ? clip(body.reply, 40) : null, files.length ? JSON.stringify(files) : null, e.ts);
        db.run('UPDATE convs SET last=MAX(last, ?) WHERE id=?', e.ts, e.conv);
        for (const f of files) db.run('INSERT INTO files (hash, name, mime, size) VALUES (?,?,?,?) ON CONFLICT(hash) DO NOTHING', f.hash, f.name, f.mime, f.size);
        // Edits and deletes that arrived before the message (a rebuild replays them in order anyway).
        if (!this.rebuilding) for (const x of db.all(`SELECT * FROM events WHERE conv=? AND type IN ('msg.edit','msg.del') ORDER BY ts`, e.conv)) {
          const b = JSON.parse(x.body); if (b.msg === e.id) this.apply(x, b);
        }
        if (e.author !== this.id) for (const f of files) if (f.size <= AUTO_FETCH_MAX) this.fetchFile(f.hash).catch(() => {});
        break;
      }
      case 'msg.edit': db.run('UPDATE messages SET body=?, edited=? WHERE id=? AND author=? AND edited<? AND deleted=0', clip(body.body, 4000), e.ts, body.msg, e.author, e.ts); break;
      case 'msg.del': db.run(`UPDATE messages SET deleted=1, body='', files=NULL WHERE id=? AND author=?`, body.msg, e.author); break;
      case 'react': {
        if (!member || typeof body.emoji !== 'string' || body.emoji.length > 32) return;
        db.run(`INSERT INTO reactions (msg, user, emoji, active, ts) VALUES (?,?,?,?,?)
          ON CONFLICT(msg, user, emoji) DO UPDATE SET active=excluded.active, ts=excluded.ts WHERE excluded.ts > reactions.ts`, clip(body.msg, 40), e.author, body.emoji, body.on ? 1 : 0, e.ts);
        break;
      }
    }
  }
  isMemberAt(conv, user) { return this.everMember(conv, user); }
  // Rebuild a chat's views from its events (after a membership change, or when it first appears).
  rebuild(conv) {
    const evs = this.db.all('SELECT * FROM events WHERE conv=? ORDER BY ts, id', conv);
    if (conv.startsWith('g')) {
      const create = evs.find(e => e.type === 'group.create');
      if (!create) return;
      this.db.tx(() => {
        this.db.run(`INSERT INTO convs (id, kind, owner, created) VALUES (?, 'group', ?, ?) ON CONFLICT(id) DO NOTHING`, conv, create.author, create.ts);
        this.db.run('UPDATE convs SET owner=NULL, name_ts=0 WHERE id=?', conv);
        this.db.run('DELETE FROM members WHERE conv=?', conv);
        this.db.run('DELETE FROM channels WHERE conv=?', conv);
        this.db.run('DELETE FROM reactions WHERE msg IN (SELECT id FROM messages WHERE conv=?)', conv);
        this.db.run('DELETE FROM messages WHERE conv=?', conv);
        this.ensureGeneral(conv);
        const order = [create, ...evs.filter(e => e !== create)];
        this.rebuilding = true;
        try { for (const e of order) this.apply(e, JSON.parse(e.body)); } finally { this.rebuilding = false; }
      });
    } else {
      for (const e of evs) this.apply(e, JSON.parse(e.body));
    }
  }
  ensureGeneral(conv) { this.db.run(`INSERT INTO channels (id, conv, name, created) VALUES (?, ?, 'general', 0) ON CONFLICT(id) DO NOTHING`, conv, conv); }
  ensureDm(other) {
    const id = dmId(this.id, other);
    this.db.run(`INSERT INTO convs (id, kind, created) VALUES (?, 'dm', ?) ON CONFLICT(id) DO NOTHING`, id, Date.now());
    setMember(this.db, id, this.id, 1, 0); setMember(this.db, id, other, 1, 0);
    this.ensureGeneral(id);
    return id;
  }
  sharedConvs(user) {
    return this.db.all(`SELECT a.conv FROM members a JOIN members b ON a.conv=b.conv WHERE a.user=? AND b.user=? AND a.active=1 AND b.active=1`, this.id, user).map(r => r.conv);
  }

  // ---------- sync: compare per-author counts, then trade the missing events ----------
  sendSummary(peer) {
    const convs = {};
    for (const conv of this.sharedConvs(peer.id)) convs[conv] = this.authorStats(conv);
    peer.send({ t: 'sum', convs });
  }
  authorStats(conv) {
    const out = {};
    for (const r of this.db.all('SELECT author, COUNT(*) AS n, MAX(ts) AS m FROM events WHERE conv=? GROUP BY author', conv)) out[r.author] = [r.n, r.m];
    return out;
  }
  onSummary(peer, msg) {
    for (const [conv, theirs] of Object.entries(msg.convs || {})) {
      if (!this.isMember(conv, peer.id) && !this.db.get('SELECT 1 AS x FROM convs WHERE id=?', conv)) { peer.send({ t: 'need', conv }); continue; }
      if (!this.isMember(conv, peer.id)) continue;
      const mine = this.authorStats(conv);
      const authors = new Set([...Object.keys(mine), ...Object.keys(theirs || {})]);
      const differ = [...authors].filter(a => String(mine[a]) !== String(theirs?.[a]));
      if (differ.length) this.sendIds(peer, conv, differ);
    }
  }
  sendIds(peer, conv, authors) {
    const rows = authors
      ? this.db.all(`SELECT id FROM events WHERE conv=? AND author IN (${authors.map(() => '?').join(',')})`, conv, ...authors)
      : this.db.all('SELECT id FROM events WHERE conv=?', conv);
    peer.send({ t: 'ids', conv, authors: authors || null, ids: rows.map(r => r.id) });
  }
  onIds(peer, msg) {
    const theirs = new Set(msg.ids || []);
    const mineRows = msg.authors
      ? this.db.all(`SELECT * FROM events WHERE conv=? AND author IN (${msg.authors.map(() => '?').join(',')})`, msg.conv, ...msg.authors)
      : this.db.all('SELECT * FROM events WHERE conv=?', msg.conv);
    const mine = new Set(mineRows.map(r => r.id));
    const want = [...theirs].filter(x => !mine.has(x));
    if (want.length) for (let i = 0; i < want.length; i += 500) peer.send({ t: 'want', ids: want.slice(i, i + 500) });
    if (this.isMember(msg.conv, peer.id)) {
      const give = mineRows.filter(r => !theirs.has(r.id)).map(r => this.wire(r));
      for (let i = 0; i < give.length; i += 200) peer.send({ t: 'ev', events: give.slice(i, i + 200) });
    }
  }
  onWant(peer, msg) {
    const out = [];
    for (const id of [].concat(msg.ids || []).slice(0, 500)) {
      const r = this.db.get('SELECT * FROM events WHERE id=?', id);
      if (r && this.isMember(r.conv, peer.id)) out.push(this.wire(r));
    }
    for (let i = 0; i < out.length; i += 200) peer.send({ t: 'ev', events: out.slice(i, i + 200) });
  }

  // ---------- chat actions ----------
  createGroup(name, members = []) {
    const conv = 'g' + crypto.randomBytes(15).toString('hex').slice(0, 30);
    const list = [...new Set(members.filter(isKey))].filter(u => u !== this.id && this.relation(u) === 'friend');
    this.publish(conv, 'group.create', { name: clip(name, 64).trim() || '' , members: [] });
    for (const u of list) this.addToGroup(conv, u);
    return conv;
  }
  addToGroup(conv, user) {
    if (!this.isMember(conv, this.id)) throw new Error('You are not in this group.');
    const u = this.db.get('SELECT name, avatar FROM users WHERE id=?', user);
    this.publish(conv, 'group.add', { user, profile: u ? { name: u.name, avatar: u.avatar } : null }, [user]);
    this.connect(user);
  }
  leaveGroup(conv) { this.publish(conv, 'group.leave', {}); }
  kick(conv, user) { this.publish(conv, 'group.kick', { user }); }
  renameGroup(conv, name) { this.publish(conv, 'group.rename', { name: clip(name, 64) }); }
  createChannel(conv, name) { const id = 'c' + rid(); this.publish(conv, 'channel.create', { id, name }); return id; }
  renameChannel(conv, id, name) { this.publish(conv, 'channel.rename', { id, name }); }
  deleteChannel(conv, id) { this.publish(conv, 'channel.delete', { id }); }
  send(conv, { channel, body, reply, files }) {
    body = clip(body, 4000);
    files = sanitizeFiles(files);
    if (!body.trim() && !files.length) throw new Error('Empty message.');
    return this.publish(conv, 'msg', { channel: channel || conv, body, reply: reply || null, files });
  }
  edit(conv, msg, body) { this.publish(conv, 'msg.edit', { msg, body: clip(body, 4000) }); }
  remove(conv, msg) { this.publish(conv, 'msg.del', { msg }); }
  react(conv, msg, emoji, on) { this.publish(conv, 'react', { msg, emoji, on: !!on }); }
  typing(conv, channel) { this.broadcast({ t: 'typing', conv, channel }, id => this.isMember(conv, id)); }

  // ---------- voice presence & call signalling (media itself is WebRTC between browsers) ----------
  setVoice(conv, state) {
    if (!this.isMember(conv, this.id)) return;
    // One call at a time.
    for (const [c, m] of this.voice) if (c !== conv && m.has(this.id) && state) { m.delete(this.id); this.broadcast({ t: 'voice', conv: c, state: null }, id => this.isMember(c, id)); this.emit('voice', { conv: c }); }
    const m = this.voice.get(conv) || new Map();
    if (state) m.set(this.id, cleanVoice(state)); else m.delete(this.id);
    this.voice.set(conv, m);
    this.broadcast({ t: 'voice', conv, state: state ? m.get(this.id) : null }, id => this.isMember(conv, id));
    this.emit('voice', { conv });
  }
  onVoice(from, msg) {
    if (!this.isMember(msg.conv, from)) return;
    const m = this.voice.get(msg.conv) || new Map();
    const had = m.has(from);
    if (!had && !msg.state) return;
    if (msg.state) m.set(from, cleanVoice(msg.state)); else m.delete(from);
    this.voice.set(msg.conv, m);
    this.emit('voice', { conv: msg.conv, from, joined: !had, left: !msg.state });
  }
  dropVoice(user) {
    clearTimeout(this.lost.get(user)); this.lost.delete(user);
    for (const [conv, m] of this.voice) if (m.delete(user)) this.emit('voice', { conv, lost: user });
  }
  signal(conv, to, data) { if (this.isMember(conv, to)) this.peers.get(to)?.send({ t: 'rtc', conv, data }); }
  voiceState() {
    const out = {};
    for (const [conv, m] of this.voice) if (m.size) out[conv] = Object.fromEntries(m);
    return out;
  }

  // ---------- files ----------
  filePath(hash) { return path.join(this.dir, 'files', hash); }
  hasFile(hash) { return /^[0-9a-f]{64}$/.test(hash) && fs.existsSync(this.filePath(hash)); }
  saveFile(buf, name, mime) {
    if (buf.length > MAX_FILE) throw new Error('File is too big (max 512 MB).');
    const hash = sha256(buf);
    if (!this.hasFile(hash)) fs.writeFileSync(this.filePath(hash), buf);
    this.db.run('INSERT INTO files (hash, name, mime, size, have) VALUES (?,?,?,?,1) ON CONFLICT(hash) DO UPDATE SET have=1', hash, clip(name, 200), clip(mime, 100), buf.length);
    return { hash, name: clip(name, 200), mime: clip(mime, 100), size: buf.length };
  }
  async saveFileFrom(tmp, name, mime) {
    const hash = await new Promise((res, rej) => { const h = crypto.createHash('sha256'); fs.createReadStream(tmp).on('data', d => h.update(d)).on('end', () => res(h.digest('hex'))).on('error', rej); });
    const size = fs.statSync(tmp).size;
    if (this.hasFile(hash)) fs.rmSync(tmp, { force: true }); else fs.renameSync(tmp, this.filePath(hash));
    this.db.run('INSERT INTO files (hash, name, mime, size, have) VALUES (?,?,?,?,1) ON CONFLICT(hash) DO UPDATE SET have=1', hash, clip(name, 200), clip(mime, 100), size);
    return { hash, name: clip(name, 200), mime: clip(mime, 100), size };
  }
  // Ask online peers for a file one by one until someone has it.
  fetchFile(hash, timeout = 60000) {
    if (!/^[0-9a-f]{64}$/.test(hash)) return Promise.reject(new Error('bad hash'));
    if (this.hasFile(hash)) return Promise.resolve(this.filePath(hash));
    return new Promise((resolve, reject) => {
      const list = this.waiting.get(hash) || [];
      const timer = setTimeout(() => { done(null); }, timeout);
      const done = ok => { clearTimeout(timer); ok ? resolve(ok) : reject(new Error('Nobody online has this file right now.')); };
      list.push(done);
      this.waiting.set(hash, list);
      if (!this.incoming.has(hash)) this.askNext(hash, new Set());
    });
  }
  askNext(hash, tried) {
    const peer = [...this.peers.values()].find(p => p.hello && !tried.has(p.id));
    if (!peer) { this.finishWait(hash, null); return; }
    tried.add(peer.id);
    const tmp = this.filePath(hash) + '.' + rid() + '.part';
    this.incoming.set(hash, { fd: fs.openSync(tmp, 'w'), tmp, got: 0, from: peer.id, tried, hasher: crypto.createHash('sha256') });
    peer.send({ t: 'file.want', hash });
  }
  abortIncoming(hash) {
    const f = this.incoming.get(hash); if (!f) return;
    this.incoming.delete(hash);
    try { fs.closeSync(f.fd); } catch {} fs.rmSync(f.tmp, { force: true });
    if (this.waiting.has(hash)) this.askNext(hash, f.tried);
  }
  finishWait(hash, file) { for (const done of this.waiting.get(hash) || []) done(file); this.waiting.delete(hash); }
  onFileData(peer, h, bytes) {
    const f = this.incoming.get(h.hash);
    if (!f || f.from !== peer.id || !bytes || h.off !== f.got) return;
    fs.writeSync(f.fd, bytes); f.hasher.update(bytes); f.got += bytes.length;
    if (f.got > MAX_FILE) return this.abortIncoming(h.hash);
    if (!h.last) return;
    fs.closeSync(f.fd);
    this.incoming.delete(h.hash);
    if (f.hasher.digest('hex') !== h.hash) { fs.rmSync(f.tmp, { force: true }); if (this.waiting.has(h.hash)) this.askNext(h.hash, f.tried); return; }
    fs.renameSync(f.tmp, this.filePath(h.hash));
    this.db.run('INSERT INTO files (hash, size, have) VALUES (?,?,1) ON CONFLICT(hash) DO UPDATE SET have=1', h.hash, f.got);
    this.finishWait(h.hash, this.filePath(h.hash));
    this.emit('file', { hash: h.hash });
  }
  async serveFile(peer, hash) {
    if (!this.hasFile(hash)) return peer.send({ t: 'file.none', hash });
    const fd = fs.openSync(this.filePath(hash), 'r');
    try {
      const size = fs.fstatSync(fd).size;
      const buf = Buffer.allocUnsafe(CHUNK);
      let off = 0;
      do {
        const n = fs.readSync(fd, buf, 0, CHUNK, off);
        const last = off + n >= size;
        const ok = peer.sendBin({ t: 'file.data', hash, off, last }, Buffer.from(buf.subarray(0, n)));
        off += n;
        if (!ok) await new Promise(r => { peer.socket.once('drain', r); peer.socket.once('close', r); });
        if (peer.socket.destroyed) return;
      } while (off < size);
    } finally { fs.closeSync(fd); }
  }
}

function eventBytes(e) { return JSON.stringify([e.id, e.conv, e.author, e.ts, e.type, e.b]); }
function wireRel(rel) { return rel === 'friend' ? 'friend' : rel === 'out' ? 'out' : rel === 'in' ? 'in' : 'none'; }
function setMember(db, conv, user, active, ts) {
  db.run(`INSERT INTO members (conv, user, active, ts) VALUES (?,?,?,?) ON CONFLICT(conv, user) DO UPDATE SET active=excluded.active, ts=excluded.ts WHERE excluded.ts >= members.ts`, conv, user, active, ts);
}
function cleanChannel(name) { return clip(name, 40).toLowerCase().trim().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}_-]/gu, '') || 'channel'; }
function sanitizeFiles(files) {
  return [].concat(files || []).slice(0, 10).filter(f => f && /^[0-9a-f]{64}$/.test(f.hash)).map(f => ({
    hash: f.hash, name: clip(f.name || 'file', 200), mime: clip(f.mime || 'application/octet-stream', 100),
    size: Math.max(0, Number(f.size) || 0), w: Number(f.w) || undefined, h: Number(f.h) || undefined,
  }));
}
function cleanVoice(s) {
  return { mic: !!s.mic, deaf: !!s.deaf, cam: !!s.cam, screen: !!s.screen, since: Number(s.since) || Date.now() };
}
