// One small store for the whole page: server state, open view, message pages, typing, toasts, calls.
import { useSyncExternalStore, useRef } from 'react';
import { api, post } from './api.js';
import { sounds } from './sounds.js';

let state = {
  ready: false, error: null,
  me: null, users: [], convs: [], voice: {}, settings: {},
  callPage: null,   // id of the Wolf page that holds my call
  view: { kind: 'home', tab: 'online' },
  pages: {},        // channel -> { messages: [], replies: {}, more, loaded }
  typing: {},       // channel -> { user: until }
  toasts: [],
  call: null,       // filled by rtc.js: { conv, mic, deaf, cam, screen, peers: {}, speaking: {} }
  ringing: [],      // chats calling me, oldest first
  socket: 'connecting',
};
const subs = new Set();
export const subscribe = fn => { subs.add(fn); return () => subs.delete(fn); };
export const getState = () => state;
export function setState(patch) {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
  for (const fn of subs) fn();
}
export function useStore(sel = s => s) {
  const last = useRef();
  return useSyncExternalStore(subscribe, () => {
    const v = sel(state);
    // Keep the same reference for shallow-equal arrays/objects so components do not re-render for nothing.
    if (last.current !== undefined && shallowEqual(last.current, v)) return last.current;
    last.current = v; return v;
  });
}
function shallowEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every(k => Object.is(a[k], b[k]));
}

// ---------- helpers ----------
// Stable objects, so components selecting a user do not see a "new" user on every read.
let meCache = [null, null]; const unknownCache = new Map();
export const userById = id => {
  if (id === state.me?.id) { if (meCache[0] !== state.me) meCache = [state.me, { ...state.me, online: true, relation: 'self' }]; return meCache[1]; }
  const u = state.users.find(x => x.id === id);
  if (u) return u;
  if (!unknownCache.has(id)) unknownCache.set(id, { id, name: 'Unknown', status: 'offline' });
  return unknownCache.get(id);
};
export const convById = id => state.convs.find(c => c.id === id);
export function convTitle(c) {
  if (!c) return '';
  if (c.kind === 'dm') return userById(c.other).name;
  if (c.name) return c.name;
  const names = c.members.filter(m => m !== state.me?.id).map(m => userById(m).name);
  return names.length ? names.slice(0, 3).join(', ') + (names.length > 3 ? ` +${names.length - 3}` : '') : 'Just you';
}

let toastId = 0;
export function toast(text, kind = 'info') {
  const id = ++toastId;
  setState(s => ({ toasts: [...s.toasts, { id, text, kind }] }));
  setTimeout(() => setState(s => ({ toasts: s.toasts.filter(t => t.id !== id) })), 4200);
}
export const fail = e => toast(e.message || String(e), 'error');

// ---------- loading ----------
let pageBuild = null, reloading = false;
function reloadWhenFree() {
  if (reloading) return; reloading = true;
  // Never during a call; a bar says a new version is waiting, and one click reloads now.
  const go = () => { if (state.call) { if (!state.updateReady) setState({ updateReady: true }); return setTimeout(go, 3000); } location.reload(); };
  go();
}
export async function refresh() {
  try {
    const s = await api('/api/state');
    setState({ ...s, ready: true, error: null });
    // Wolf was updated while this page stayed open (Dispatch keeps it loaded): load the new page, but never during a call.
    if (s.build) { pageBuild ??= s.build; if (s.build !== pageBuild) reloadWhenFree(); }
    const v = state.view;
    if (v.conv && !s.convs.some(c => c.id === v.conv)) openHome();
  } catch (e) { setState({ error: e.message }); }
}
let refreshTimer = null;
export const refreshSoon = () => { clearTimeout(refreshTimer); refreshTimer = setTimeout(refresh, 80); };

export function openHome(tab = state.view.tab || 'online') { setState({ view: { kind: 'home', tab } }); }
export function openConv(conv, channel) {
  const c = convById(conv);
  const ch = channel || (state.view.conv === conv ? state.view.channel : null) || lastChannel[conv] || conv;
  lastChannel[conv] = ch;
  setState({ view: { kind: 'chat', conv, channel: c?.channels.some(x => x.id === ch) ? ch : conv } });
  loadPage(state.view.channel);
}
const lastChannel = {};
export async function openDm(userId) { const { conv } = await post(`/api/dm/${userId}`); await refresh(); openConv(conv); }

export async function loadPage(channel, older = false) {
  const page = state.pages[channel];
  if (page?.loading || (older && !page?.more) || (!older && page?.loaded)) { if (!older) markRead(channel); return; }
  setPage(channel, { loading: true });
  try {
    const before = older && page?.messages[0] ? `&before=${page.messages[0].ts}` : '';
    const r = await api(`/api/messages?channel=${channel}${before}`);
    const cur = state.pages[channel] || { messages: [] };
    const merged = older ? [...r.messages, ...cur.messages] : mergeById(r.messages, cur.messages);
    setPage(channel, { messages: merged, replies: { ...cur.replies, ...r.replies }, more: r.more, loaded: true, loading: false });
    if (!older) markRead(channel);
  } catch (e) { setPage(channel, { loading: false }); fail(e); }
}
function mergeById(a, b) { const m = new Map(); for (const x of [...a, ...b]) m.set(x.id, x); return [...m.values()].sort((x, y) => x.ts - y.ts); }
function setPage(channel, patch) { setState(s => ({ pages: { ...s.pages, [channel]: { messages: [], replies: {}, ...s.pages[channel], ...patch } } })); }

let readTimer = {};
export function markRead(channel) {
  const page = state.pages[channel]; const last = page?.messages.at(-1);
  setState(s => ({ convs: s.convs.map(c => c.channels.some(x => x.id === channel) ? { ...c, channels: c.channels.map(x => x.id === channel ? { ...x, unread: 0 } : x) } : c) }));
  clearTimeout(readTimer[channel]);
  readTimer[channel] = setTimeout(() => post('/api/read', { channel, ts: last?.ts || Date.now() }).catch(() => {}), 300);
}

// ---------- live updates ----------
let ws = null;
export const wsSend = msg => { if (ws?.readyState === 1) ws.send(JSON.stringify(msg)); };
const handlers = new Set();
export const onSocket = fn => { handlers.add(fn); return () => handlers.delete(fn); };

export function connect() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws.onopen = () => { setState({ socket: 'up' }); refresh(); for (const h of handlers) h({ t: 'open' }); };
  ws.onclose = () => { setState({ socket: 'down' }); setTimeout(connect, 1500); };
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.t === 'change') refreshSoon();
    else if (m.t === 'msg') onMessage(m.message, m.fresh);
    else if (m.t === 'typing') {
      setState(s => ({ typing: { ...s.typing, [m.channel]: { ...s.typing[m.channel], [m.user]: Date.now() + 6000 } } }));
      setTimeout(() => setState(s => ({ typing: { ...s.typing } })), 6100);
    } else if (m.t === 'voice') setState({ voice: m.voice, callPage: m.holder });
    for (const fn of handlers) fn(m);
  };
}

function onMessage(msg, fresh) {
  const page = state.pages[msg.channel];
  if (page?.loaded) setPage(msg.channel, { messages: mergeById(page.messages, [msg]) });
  if (!fresh || msg.author === state.me?.id) return;
  // Typing stops when the message lands.
  setState(s => { const t = { ...s.typing[msg.channel] }; delete t[msg.author]; return { typing: { ...s.typing, [msg.channel]: t } }; });
  const looking = state.view.channel === msg.channel && document.visibilityState === 'visible' && document.hasFocus();
  if (looking) markRead(msg.channel);
  else {
    if (state.settings.sounds !== false && state.me?.status !== 'dnd') sounds.message();
    notify(msg);
  }
}
function notify(msg) {
  if (state.settings.notify === false || state.me?.status === 'dnd' || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  if (document.visibilityState === 'visible' && document.hasFocus()) return;
  const c = convById(msg.conv); const u = userById(msg.author);
  const n = new Notification(c?.kind === 'group' ? `${u.name} in ${convTitle(c)}` : u.name, { body: msg.body || (msg.files.length ? 'Sent a file' : ''), icon: u.avatar ? `/api/files/${u.avatar}` : '/icon-192.png', silent: true });
  n.onclick = () => { window.focus(); openConv(msg.conv, msg.channel); n.close(); };
}

export function typingUsers(channel) {
  const now = Date.now();
  return Object.entries(state.typing[channel] || {}).filter(([, until]) => until > now).map(([u]) => u);
}
