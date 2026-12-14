// Pop a stream (or the whole call) into its own always-on-top window, like Discord's pop-out,
// so it can stay on screen while you work in other apps or other Dispatch tabs.
// Document Picture-in-Picture gives a full mini call window; where it is missing (inside an
// iframe, older engines) the video itself goes into the browser's picture-in-picture window.
import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Mic, MicOff, Headphones, HeadphoneOff, PhoneOff } from 'lucide-react';
import { useStore, setState, getState, userById, toast } from '../lib/store.js';
import { toggleMute, toggleDeaf, leave } from '../lib/rtc.js';
import { Avatar } from './ui.jsx';

// Document PiP only works in a top-level page; inside Dispatch's frame the video itself is popped out.
export const canPopCall = () => 'documentPictureInPicture' in window && window.top === window;

export async function popOut(key, video) {
  if (canPopCall()) {
    try {
      getState().popout?.win.close();
      const win = await window.documentPictureInPicture.requestWindow({ width: key ? 560 : 320, height: key ? 360 : 220 });
      const base = win.document.createElement('base'); base.href = location.origin + '/'; win.document.head.append(base);
      for (const sheet of document.styleSheets) {
        try { const st = win.document.createElement('style'); st.textContent = [...sheet.cssRules].map(r => r.cssText).join('\n'); win.document.head.append(st); }
        catch { if (sheet.href) { const l = win.document.createElement('link'); l.rel = 'stylesheet'; l.href = sheet.href; win.document.head.append(l); } }
      }
      win.document.body.className = 'popwin-body';
      win.document.title = 'Wolf';
      win.addEventListener('pagehide', () => { if (getState().popout?.win === win) setState({ popout: null }); });
      setState({ popout: { win, key } });
      return;
    } catch {}
  }
  if (!video) return toast('Nothing to pop out yet.');
  if (video.readyState < 1) await new Promise(r => { video.addEventListener('loadedmetadata', r, { once: true }); setTimeout(r, 3000); });
  await video.requestPictureInPicture().catch(e => toast(`Could not pop out: ${e.message}`, 'error'));
}

export function PopoutHost() {
  const pop = useStore(s => s.popout);
  const inCall = useStore(s => !!s.call);
  useEffect(() => { if (pop && !inCall) pop.win.close(); }, [pop, inCall]);
  if (!pop || !inCall) return null;
  return createPortal(<MiniCall focus={pop.key} />, pop.win.document.body);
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
          <button className={`popwin-btn ${!call.mic ? 'is-on' : ''}`} onClick={toggleMute} aria-label={call.mic ? 'Mute' : 'Unmute'}>{call.mic ? <Mic size={16} /> : <MicOff size={16} />}</button>
          <button className={`popwin-btn ${call.deaf ? 'is-on' : ''}`} onClick={toggleDeaf} aria-label={call.deaf ? 'Undeafen' : 'Deafen'}>{call.deaf ? <HeadphoneOff size={16} /> : <Headphones size={16} />}</button>
          <button className="popwin-btn is-leave" onClick={() => leave()} aria-label="Leave call"><PhoneOff size={16} /></button>
        </div>
      </div>
    </div>
  );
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
