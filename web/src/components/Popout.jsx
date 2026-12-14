// Pop a stream (or the whole call) into its own window, like Discord's pop-out,
// so it can stay on screen while you work in other apps or other Dispatch tabs.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MessageSquare, SendHorizontal, Signal, X, Phone, Video } from 'lucide-react';
import { useStore, setState, getState, userById, toast, convById, convTitle, loadPage, markRead, wsSend, fail } from '../lib/store.js';
import { stopScreen, pttName, mouseCode, join, toggleCamera } from '../lib/rtc.js';
import { post, fileUrl } from '../lib/api.js';
import { renderBody, clock, duration } from '../lib/format.jsx';
import { buildTiles, focusedTile, Tile, Controls } from './CallStage.jsx';
import { callStatus } from './Sidebar.jsx';
import { Avatar, IconButton, Toasts } from './ui.jsx';
import { useTick } from './hooks.js';

// The pop-out is a real window (resize, maximize, move to another screen), like Discord's.
// Inside Dispatch it opens as its own always-on-top window; in a browser as a popup window.
// Where no window may be opened, Document Picture-in-Picture or the video's own picture-in-picture is used.
// Wolf itself popped out into a window: that window is the pop-out, so nothing inside it pops out again.
export const POPPED = new URLSearchParams(location.search).has('popped');
if (POPPED) document.documentElement.classList.add('is-popped');
export const canPopCall = () => !POPPED;

function dress(win) {
  const doc = win.document;
  const base = doc.createElement('base'); base.href = location.origin + '/'; doc.head.append(base);
  for (const sheet of document.styleSheets) {
    try { const st = doc.createElement('style'); st.textContent = [...sheet.cssRules].map(r => r.cssText).join('\n'); doc.head.append(st); }
    catch { if (sheet.href) { const l = doc.createElement('link'); l.rel = 'stylesheet'; l.href = sheet.href; doc.head.append(l); } }
  }
  doc.documentElement.style.background = '#08090a';
  doc.body.className = 'popwin-body';
  doc.title = 'Wolf';
}

// conv: pop out a conversation (its chat, and its call when there is one) even when I am not in a call.
export async function popOut(key, video, conv = null) {
  if (POPPED) return;
  const old = getState().popout?.win;
  if (old && !old.closed) { setState({ popout: { win: old, key, conv } }); old.focus(); return; }
  const w = 720, h = 480;
  // A real window first.
  try {
    const win = window.open('', 'dispatch-popout', `popup,width=${w},height=${h},left=${screenX + 80},top=${screenY + 80}`);
    if (win && win.document) {
      win.document.open(); win.document.write('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>'); win.document.close();
      dress(win);
      setState({ popout: { win, key, conv } });
      return;
    }
  } catch {}
  if ('documentPictureInPicture' in window && window.top === window) {
    try {
      const win = await window.documentPictureInPicture.requestWindow({ width: w, height: h });
      dress(win);
      setState({ popout: { win, key, conv } });
      return;
    } catch {}
  }
  if (!video) return toast('Nothing to pop out yet.');
  if (video.readyState < 1) await new Promise(r => { video.addEventListener('loadedmetadata', r, { once: true }); setTimeout(r, 3000); });
  await video.requestPictureInPicture().catch(e => toast(`Could not pop out: ${e.message}`, 'error'));
}

// Shortcuts and push to talk listen on the main page; keys pressed in this window are passed on to them.
function forwardKeys(win) {
  const typing = el => el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
  const key = e => {
    // While typing a message only combos count; a plain letter is just a letter.
    if (typing(e.target) && !e.ctrlKey && !e.metaKey && !e.altKey) return;
    const copy = new KeyboardEvent(e.type, e);
    if (!window.dispatchEvent(copy)) e.preventDefault();
  };
  const mouse = e => { if (mouseCode(e)) window.dispatchEvent(new MouseEvent(e.type, e)); };
  win.addEventListener('keydown', key); win.addEventListener('keyup', key);
  win.addEventListener('mousedown', mouse); win.addEventListener('mouseup', mouse);
  win.addEventListener('blur', () => window.dispatchEvent(new Event('blur')));
}

// The window gets its own React root (events do not cross documents), reading the same store.
export function PopoutHost() {
  const pop = useStore(s => s.popout);
  const inCall = useStore(s => !!s.call);
  const root = useRef(null);
  useEffect(() => {
    if (!pop) return;
    const win = pop.win;
    if (!inCall && !pop.conv) { win.close(); setState({ popout: null }); return; }
    if (!root.current || root.current.win !== win) {
      const el = win.document.body.appendChild(win.document.createElement('div'));
      el.className = 'popwin-root';
      root.current = { win, r: createRoot(el) };
      const devices = win.navigator.mediaDevices;
      let poll = 0;
      const gone = () => {
        clearInterval(poll);
        // A screen share that this window had to start ends with it: say so to the others.
        if (getState().call?.screen?.from === devices) stopScreen();
        if (getState().popout?.win === win) setState({ popout: null });
      };
      win.addEventListener('pagehide', gone);
      poll = setInterval(() => { if (win.closed) gone(); }, 800);
      forwardKeys(win);
    }
    root.current.r.render(<MiniCall key={(pop.conv || '') + (pop.key || 'call')} focusKey={pop.key} convId={pop.conv} />);
  }, [pop, inCall]);
  useEffect(() => { if (!pop && root.current) { try { root.current.r.unmount(); } catch {} root.current = null; } }, [pop]);
  // The window cannot live without this page.
  useEffect(() => {
    const close = () => getState().popout?.win.close();
    window.addEventListener('pagehide', close);
    return () => { window.removeEventListener('pagehide', close); close(); };
  }, []);
  return null;
}

// The call, in a window: everyone in it, their screens and cameras, the same controls as in the chat, and the chat itself.
function MiniCall({ focusKey, convId }) {
  const conv = useStore(s => convId || s.call?.conv);
  const call = useStore(s => s.call?.conv === conv ? s.call : null);
  const voice = useStore(s => s.voice[conv] || {});
  const me = useStore(s => s.me.id);
  const title = useStore(s => convTitle(convById(conv)));
  const unread = useStore(s => convById(conv)?.channels.reduce((n, c) => n + c.unread, 0) || 0);
  const pttKey = useStore(s => pttName(s.settings?.pttKey));
  const [focus, setFocus] = useState(focusKey || null);
  const [chat, setChat] = useState(!!convId);
  const stage = useRef(null);
  const top = useRef(null);
  useTick(1000);
  const tiles = call ? buildTiles(call, voice, me) : [];
  const focused = focusedTile(tiles, focus);
  const cols = useColumns(stage, focused ? 0 : tiles.length);
  useEffect(() => { const doc = top.current?.ownerDocument; if (doc && title) doc.title = `${title} · Wolf`; }, [title]);
  if (!conv) return null;
  if (!call) return <PopIdle conv={conv} title={title} voice={voice} top={top} />;
  const [quality, label] = callStatus(Object.values(call.peers).map(p => p.state).join(','));
  const pick = t => setFocus(focused?.key === t.key ? '' : t.stream ? t.key : focus);
  return (
    <div className="popwin" ref={top}>
      <header className="popwin-head">
        <span className={`call-state is-${quality}`} title={label}><Signal size={14} strokeWidth={2} /><span>{label}</span></span>
        <span className="popwin-title">{title} · {duration(call.since)}</span>
        {call.ptt && call.mic && <span className={`call-ptt ${call.talk ? 'is-talking' : ''}`}>{call.talk ? 'Talking' : `Hold ${pttKey} to talk`}</span>}
        <button type="button" className={`popwin-chat-btn ${chat ? 'is-on' : ''}`} onClick={() => setChat(!chat)} aria-pressed={chat} aria-label={chat ? 'Hide chat' : 'Show chat'}>
          <MessageSquare size={15} strokeWidth={1.75} />Chat{!chat && unread > 0 && <span className="count">{unread}</span>}
        </button>
      </header>
      <div className="popwin-main">
        <div className="popwin-stage" ref={stage}>
          <div className={`tiles ${focused ? 'has-focus' : ''}`} style={{ '--cols': cols, '--rows': Math.ceil(tiles.length / cols) }}>
            {focused && <Tile key={focused.key} t={focused} big inPopout onClick={() => pick(focused)} />}
            <div className="tile-strip">
              {tiles.filter(t => t !== focused).map(t => <Tile key={t.key} t={t} inPopout onClick={() => pick(t)} />)}
            </div>
          </div>
        </div>
        {chat && <PopChat conv={conv} onClose={() => setChat(false)} />}
      </div>
      <Controls call={call} inPopout />
      <Toasts />
    </div>
  );
}

// A conversation popped out while I am not in its call: who is in the call, a way in, and the chat.
function PopIdle({ conv, title, voice, top }) {
  const here = Object.keys(voice);
  const [busy, setBusy] = useState(false);
  const go = async video => { setBusy(true); try { await join(conv); if (video) await toggleCamera(); } catch (e) { fail(e); } finally { setBusy(false); } };
  return (
    <div className="popwin is-idle" ref={top}>
      <header className="popwin-head">
        <span className="popwin-title">{title}</span>
      </header>
      <div className="popwin-main">
        <div className="popwin-lobby">
          {here.length
            ? <div className="popwin-here">{here.map(id => <Avatar key={id} id={id} size={56} />)}</div>
            : <img className="popwin-lobby-art" src="/art/asleep.webp" alt="" />}
          <p className="popwin-lobby-text">{here.length ? `${here.map(id => userById(id).name).join(', ')} ${here.length === 1 ? 'is' : 'are'} in the call` : 'Quiet here. Nobody is in a call.'}</p>
          <div className="popwin-lobby-btns">
            <button className="btn primary" disabled={busy} onClick={() => go(false)}><Phone size={16} strokeWidth={2} />{here.length ? 'Join call' : 'Start a call'}</button>
            <button className="btn" disabled={busy} onClick={() => go(true)}><Video size={16} strokeWidth={2} />With camera</button>
          </div>
        </div>
        <PopChat conv={conv} />
      </div>
      <Toasts />
    </div>
  );
}

// As many columns as give the biggest 16:10 tiles in the space there is.
function useColumns(ref, n) {
  const [cols, setCols] = useState(1);
  useLayoutEffect(() => {
    const el = ref.current; if (!el || !n) return;
    const view = el.ownerDocument.defaultView;
    const fit = () => {
      let best = 1, size = 0;
      for (let c = 1; c <= n; c++) { const w = Math.min(el.clientWidth / c, el.clientHeight / Math.ceil(n / c) * 1.6); if (w > size + 1) { best = c; size = w; } }
      setCols(best);
    };
    fit();
    // The observer of the window the element is in; the main page's one does not see it.
    const ro = new view.ResizeObserver(fit); ro.observe(el);
    return () => ro.disconnect();
  }, [n]);
  return cols;
}

// The newest messages of the call's chat, with a line to answer.
function PopChat({ conv, onClose }) {
  const channel = useStore(s => s.view.conv === conv ? s.view.channel : conv);
  const messages = useStore(s => s.pages[channel]?.messages);
  const [text, setText] = useState('');
  const list = useRef(null);
  const last = messages?.at(-1)?.id;
  useEffect(() => { loadPage(channel); }, [channel]);
  useLayoutEffect(() => { const el = list.current; if (el) el.scrollTop = el.scrollHeight; }, [last, channel]);
  useEffect(() => { if (last) markRead(channel); }, [last, channel]);
  const send = async e => {
    e.preventDefault();
    const body = text.trim(); if (!body) return;
    setText('');
    try { await post('/api/messages', { conv, channel, body, files: [] }); } catch (err) { fail(err); setText(body); }
  };
  const typed = e => { setText(e.target.value); if (e.target.value) wsSend({ t: 'typing', conv, channel }); };
  // Inside Dispatch a link opens in the browser through the main page, not as another app window.
  const link = e => { const a = e.target.closest('a'); if (a && window.parent !== window) { e.preventDefault(); window.open(a.href, '_blank', 'noopener'); } };
  return (
    <aside className="popwin-chat">
      <header><b>Chat</b>{onClose && <IconButton icon={X} size={15} label="Close chat" onClick={onClose} />}</header>
      <div className="popwin-msgs" ref={list} onClick={link}>
        {messages?.length === 0 && <p className="fine">No messages yet.</p>}
        {messages?.slice(-50).map(m => <PopMsg key={m.id} m={m} />)}
      </div>
      <form onSubmit={send}>
        <input value={text} onChange={typed} placeholder="Message" aria-label="Message" autoFocus />
        <button type="submit" className={`send ${text.trim() ? 'is-ready' : ''}`} aria-label="Send"><SendHorizontal size={16} strokeWidth={1.75} /></button>
      </form>
    </aside>
  );
}
function PopMsg({ m }) {
  const name = useStore(() => userById(m.author).name);
  return (
    <div className="popwin-msg">
      <Avatar id={m.author} size={24} />
      <div>
        <p className="popwin-msg-head"><b>{name}</b><time>{clock(m.ts)}</time></p>
        {m.deleted ? <p className="msg-gone">Message deleted</p> : <>
          {m.body && <div className="msg-body">{renderBody(m.body)}</div>}
          {m.files.map(f => f.type?.startsWith('image/') ? <img key={f.hash} src={fileUrl(f)} alt={f.name} /> : <a key={f.hash} href={fileUrl(f)} download={f.name}>{f.name}</a>)}
        </>}
      </div>
    </div>
  );
}
