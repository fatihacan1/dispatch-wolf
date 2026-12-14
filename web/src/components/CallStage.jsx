import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Headphones, HeadphoneOff, Video, VideoOff, MonitorUp, MonitorX, PhoneOff, Phone, Maximize2, Minimize2, Volume2, PictureInPicture2 } from 'lucide-react';
import { popOut, canPopCall } from './Popout.jsx';
import { useStore, userById } from '../lib/store.js';
import { join, leave, toggleMute, toggleDeaf, toggleCamera, startScreen, stopScreen, QUALITY, setVolume, volumeOf } from '../lib/rtc.js';
import { Avatar, IconButton, openMenu } from './ui.jsx';
import { useTick } from './hooks.js';
import { duration } from '../lib/format.jsx';

export function CallStage({ conv }) {
  const voice = useStore(s => s.voice[conv.id] || {});
  const call = useStore(s => s.call?.conv === conv.id ? s.call : null);
  const me = useStore(s => s.me.id);
  const [focus, setFocus] = useState(null);
  const [height, setHeight] = useState(() => Number(localStorage.getItem('wolf.stage')) || 340);
  const people = Object.keys(voice);
  if (!people.length && !call) return null;

  if (!call) {
    return (
      <div className="call-invite">
        <div className="call-faces">{people.slice(0, 5).map(id => <Avatar key={id} id={id} size={30} />)}</div>
        <span><b>{people.map(id => userById(id).name).slice(0, 3).join(', ')}</b> {people.length === 1 ? 'is' : 'are'} in a call</span>
        <button className="btn primary" onClick={() => join(conv.id)}><Phone size={16} strokeWidth={2} />Join</button>
      </div>
    );
  }

  const tiles = buildTiles(call, voice, me);
  const focused = focusedTile(tiles, focus);
  const alone = tiles.every(t => t.mine);

  const drag = e => {
    const startY = e.clientY, startH = height;
    const move = ev => setHeight(Math.max(180, Math.min(innerHeight - 260, startH + ev.clientY - startY)));
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); setHeight(h => { localStorage.setItem('wolf.stage', h); return h; }); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };

  return (
    <section className={`stage ${focused ? 'is-focus' : ''}`} style={{ height: focused ? Math.max(height, Math.round(innerHeight * .62)) : height }}>
      <div className={`tiles ${focused ? 'has-focus' : ''} n-${Math.min(tiles.length, 9)}`}>
        {focused && <Tile t={focused} big onClick={() => setFocus(focused.key === focus ? '' : focused.key)} />}
        <div className="tile-strip">
          {tiles.filter(t => t !== focused).map(t => <Tile key={t.key} t={t} onClick={() => t.stream ? setFocus(t.key) : null} />)}
        </div>
        {alone && <div className="stage-alone"><span className="display">{conv.kind === 'dm' ? `Calling ${userById(conv.other).name}…` : 'Waiting for the others…'}</span></div>}
      </div>
      <Controls call={call} />
      <div className="stage-resize" onPointerDown={drag} role="separator" aria-label="Resize call" />
    </section>
  );
}

// Tiles: every person, plus a separate big tile for each shared screen. The pop-out window shows the same ones.
export function buildTiles(call, voice, me) {
  const tiles = [];
  for (const id of [me, ...Object.keys(voice).filter(id => id !== me)]) {
    const mine = id === me;
    const st = mine ? { mic: call.mic, deaf: call.deaf } : voice[id] || {};
    const p = mine ? { cam: call.cam, screen: call.screen } : call.peers[id] || {};
    if (p.screen) tiles.push({ key: id + ':screen', id, kind: 'screen', stream: p.screen, mine });
    tiles.push({ key: id, id, kind: 'person', stream: p.cam, mine, st, connecting: !mine && call.peers[id]?.state && call.peers[id].state !== 'connected' });
  }
  return tiles;
}
// The one picked, else (nothing picked yet) a friend's shared screen.
export const focusedTile = (tiles, focus) => tiles.find(t => t.key === focus) || (focus === null ? tiles.find(t => t.kind === 'screen' && !t.mine) : null);

export function Tile({ t, big, onClick, inPopout }) {
  const user = useStore(() => userById(t.id));
  const speaking = useStore(s => !!s.call?.speaking?.[t.id]);
  const ref = useRef();
  const [full, setFull] = useState(false);
  useEffect(() => { if (ref.current && ref.current.srcObject !== t.stream) ref.current.srcObject = t.stream || null; }, [t.stream]);
  useEffect(() => {
    const doc = ref.current?.ownerDocument; if (!doc) return;
    const f = () => setFull(doc.fullscreenElement === ref.current?.parentElement);
    doc.addEventListener('fullscreenchange', f); return () => doc.removeEventListener('fullscreenchange', f);
  }, [!!t.stream]);
  const fullscreen = e => { e.stopPropagation(); const el = ref.current?.parentElement; if (!el) return; const doc = el.ownerDocument; doc.fullscreenElement ? doc.exitFullscreen() : el.requestFullscreen(); };
  const volumeMenu = e => !t.mine && openMenu(e, [{ label: `${user.name}'s volume`, disabled: true }, ...[0.25, 0.5, 0.75, 1].map(v => ({ label: `${Math.round(v * 100)}%${Math.abs(volumeOf(t.id) - v) < 0.01 ? '  ·  now' : ''}`, icon: Volume2, onClick: () => setVolume(t.id, v) }))]);
  return (
    <div className={`tile is-${t.kind} ${big ? 'is-big' : ''} ${speaking && t.kind === 'person' ? 'is-speaking' : ''} ${t.stream ? 'has-video' : ''} ${t.connecting ? 'is-connecting' : ''}`} onClick={onClick} onContextMenu={volumeMenu}>
      {t.stream
        ? <video ref={ref} autoPlay playsInline muted className={t.mine && t.kind === 'person' ? 'is-mirror' : ''} />
        : <div className="tile-face"><Avatar id={t.id} size={big ? 112 : 72} /></div>}
      <div className="tile-label">
        {t.kind === 'screen' ? <MonitorUp size={14} /> : t.st?.deaf ? <HeadphoneOff size={14} /> : t.st?.mic === false ? <MicOff size={14} /> : null}
        <span>{t.kind === 'screen' ? `${t.mine ? 'Your' : user.name + "'s"} screen` : t.mine ? `${user.name} (you)` : user.name}</span>
        {t.connecting && <span className="tile-wait">connecting</span>}
      </div>
      {t.stream && <div className="tile-tools">
        {!inPopout && <button onClick={e => { e.stopPropagation(); popOut(t.key, ref.current); }} aria-label="Pop out into its own window" data-tip="Pop out"><PictureInPicture2 size={16} /></button>}
        <button onClick={fullscreen} aria-label="Full screen" data-tip="Full screen">{full ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</button>
      </div>}
    </div>
  );
}

export function Controls({ call, inPopout }) {
  useTick(1000);
  const shareMenu = e => {
    const media = e.currentTarget.ownerDocument.defaultView.navigator.mediaDevices;
    openMenu(e, [
      { label: 'Share your screen', disabled: true },
      ...Object.entries(QUALITY).map(([k, q]) => ({ label: q.label, icon: MonitorUp, onClick: () => startScreen({ quality: k, audio: false, media }) })),
      '-',
      { label: '1080p · 30 fps with sound', icon: Volume2, onClick: () => startScreen({ quality: '1080p30', audio: true, media }) },
    ]);
  };
  return (
    <div className="controls">
      <span className="controls-time">{duration(call.since)}</span>
      <div className="controls-main">
        <IconButton icon={call.mic ? Mic : MicOff} label={call.mic ? 'Mute' : 'Unmute'} active={!call.mic} onClick={toggleMute} />
        <IconButton icon={call.deaf ? HeadphoneOff : Headphones} label={call.deaf ? 'Undeafen' : 'Deafen'} active={call.deaf} onClick={toggleDeaf} />
        <IconButton icon={call.cam ? Video : VideoOff} label={call.cam ? 'Turn camera off' : 'Turn camera on'} active={!!call.cam} onClick={toggleCamera} />
        {call.screen
          ? <IconButton icon={MonitorX} label="Stop sharing" active onClick={stopScreen} />
          : <IconButton icon={MonitorUp} label="Share screen" onClick={shareMenu} />}
        {!inPopout && canPopCall() && <IconButton icon={PictureInPicture2} label="Pop out the call" onClick={() => popOut(null)} />}
        <button className="btn danger leave" onClick={() => leave()}><PhoneOff size={17} strokeWidth={2} />Leave</button>
      </div>
      <span className="controls-time is-ghost" aria-hidden>{duration(call.since)}</span>
    </div>
  );
}
