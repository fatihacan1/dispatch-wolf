// Pop a stream (or the whole call) into its own window, like Discord's pop-out,
// so it can stay on screen while you work in other apps or other Dispatch tabs.
import React, { useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { Mic, MicOff, Headphones, HeadphoneOff, PhoneOff } from 'lucide-react';
import { useStore, setState, getState, userById, toast } from '../lib/store.js';
import { toggleMute, toggleDeaf, leave } from '../lib/rtc.js';
import { Avatar } from './ui.jsx';

// The pop-out is a real window (resize, maximize, move to another screen), like Discord's.
// Inside Dispatch it opens as its own always-on-top window; in a browser as a popup window.
// Where no window may be opened, Document Picture-in-Picture or the video's own picture-in-picture is used.
export const canPopCall = () => true;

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

export async function popOut(key, video) {
  const old = getState().popout?.win;
  if (old && !old.closed) { setState({ popout: { win: old, key } }); old.focus(); return; }
  const w = key ? 720 : 340, h = key ? 440 : 240;
  // A real window first.
  try {
    const win = window.open('', 'dispatch-popout', `popup,width=${w},height=${h},left=${screenX + 80},top=${screenY + 80}`);
    if (win && win.document) {
      win.document.open(); win.document.write('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>'); win.document.close();
      dress(win);
      setState({ popout: { win, key } });
      return;
    }
  } catch {}
  if ('documentPictureInPicture' in window && window.top === window) {
    try {
      const win = await window.documentPictureInPicture.requestWindow({ width: w, height: h });
      dress(win);
      setState({ popout: { win, key } });
      return;
    } catch {}
  }
  if (!video) return toast('Nothing to pop out yet.');
  if (video.readyState < 1) await new Promise(r => { video.addEventListener('loadedmetadata', r, { once: true }); setTimeout(r, 3000); });
  await video.requestPictureInPicture().catch(e => toast(`Could not pop out: ${e.message}`, 'error'));
}

// The window gets its own React root (events do not cross documents), reading the same store.
export function PopoutHost() {
  const pop = useStore(s => s.popout);
  const inCall = useStore(s => !!s.call);
  const root = useRef(null);
  useEffect(() => {
    if (!pop) return;
    const win = pop.win;
    if (!inCall) { win.close(); setState({ popout: null }); return; }
    if (!root.current || root.current.win !== win) {
      const el = win.document.body.appendChild(win.document.createElement('div'));
      root.current = { win, r: createRoot(el) };
      const gone = () => { if (getState().popout?.win === win) setState({ popout: null }); };
      win.addEventListener('pagehide', gone); win.addEventListener('beforeunload', gone);
      const poll = setInterval(() => { if (win.closed) { clearInterval(poll); gone(); } }, 800);
    }
    root.current.r.render(<MiniCall focus={pop.key} />);
  }, [pop, inCall]);
  useEffect(() => { if (!pop && root.current) { try { root.current.r.unmount(); } catch {} root.current = null; } }, [pop]);
  useEffect(() => () => getState().popout?.win.close(), []);
  return null;
}

function MiniCall({ focus }) {
  const call = useStore(s => s.call);
  const voice = useStore(s => s.voice[s.call?.conv] || {});
  const me = useStore(s => s.me.id);
  const people = [me, ...Object.keys(voice).filter(u => u !== me)];
  // The stream to show: the one that was popped, else any shared screen, else any camera.
  const streamOf = key => {
    if (!key) return null;
    const [id, kind] = key.split(':');
    const p = id === me ? { cam: call.cam, screen: call.screen } : call.peers[id] || {};
    return kind === 'screen' ? p.screen : p.cam;
  };
  const fallback = Object.entries(call.peers).map(([, p]) => p.screen || p.cam).find(Boolean);
  const stream = streamOf(focus) || (focus ? fallback : null);
  return (
    <div className={`popwin ${stream ? 'has-video' : ''}`}>
      {stream && <PipVideo stream={stream} />}
      <div className="popwin-bar">
        <div className="popwin-people">{people.map(id => <PipFace key={id} id={id} muted={id === me ? !call.mic : voice[id]?.mic === false} />)}</div>
        <div className="popwin-actions">
          <PopBtn className={!call.mic ? 'is-on' : ''} onClick={toggleMute} label={call.mic ? 'Mute' : 'Unmute'}>{call.mic ? <Mic size={16} /> : <MicOff size={16} />}</PopBtn>
          <PopBtn className={call.deaf ? 'is-on' : ''} onClick={toggleDeaf} label={call.deaf ? 'Undeafen' : 'Deafen'}>{call.deaf ? <HeadphoneOff size={16} /> : <Headphones size={16} />}</PopBtn>
          <PopBtn className="is-leave" onClick={() => leave()} label="Leave call"><PhoneOff size={16} /></PopBtn>
        </div>
      </div>
    </div>
  );
}
// React's own click handling does not reach a window opened from inside a frame, so these buttons listen natively.
function PopBtn({ className = '', onClick, label, children }) {
  const ref = useRef(null);
  const fn = useRef(onClick); fn.current = onClick;
  useEffect(() => { const el = ref.current; const h = () => fn.current(); el.addEventListener('click', h); return () => el.removeEventListener('click', h); }, []);
  return <button ref={ref} type="button" className={`popwin-btn ${className}`} aria-label={label} title={label}>{children}</button>;
}
function PipVideo({ stream }) {
  const ref = useRef();
  useEffect(() => { if (ref.current) ref.current.srcObject = stream; }, [stream]);
  return <video ref={ref} className="popwin-video" autoPlay playsInline muted />;
}
function PipFace({ id, muted }) {
  const speaking = useStore(s => !!s.call?.speaking?.[id]);
  const name = useStore(() => userById(id).name);
  return <span className={`popwin-face ${muted ? 'is-muted' : ''}`} title={name}><Avatar id={id} size={30} speaking={speaking} />{muted && <MicOff size={11} className="popwin-mute" />}</span>;
}
