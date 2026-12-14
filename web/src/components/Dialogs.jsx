import { Wordmark } from './ui.jsx';
import React, { useEffect, useRef, useState } from 'react';
import { Check, Search, Phone, PhoneOff, Camera, Download, X, Copy, Mic } from 'lucide-react';
import { useStore, setState, getState, fail, refresh, openConv, convTitle, toast, userById } from '../lib/store.js';
import { post, upload, squareAvatar, fileUrl } from '../lib/api.js';
import { Avatar, GroupAvatar, IconButton, Modal, useExitFade } from './ui.jsx';
import { SHORTCUTS, comboOf, comboFromEvent, comboKeys, pauseKeys } from '../lib/keys.js';
import { join, stopRinging, restartMic, setOutput, syncPtt, pttName, mouseCode, setRecording } from '../lib/rtc.js';

export function PeoplePicker({ title, exclude = [], confirm, onDone, onClose, children, min = 1 }) {
  const friends = useStore(s => s.users.filter(u => u.relation === 'friend' && !exclude.includes(u.id)));
  const [picked, setPicked] = useState([]);
  const [q, setQ] = useState('');
  const shown = friends.filter(u => u.name.toLowerCase().includes(q.toLowerCase())).sort((a, b) => (b.online - a.online) || a.name.localeCompare(b.name));
  const flip = id => setPicked(p => p.includes(id) ? p.filter(x => x !== id) : [...p, id]);
  return (
    <Modal title={title} onClose={onClose} width={440}>
      {close => <>
        {children}
        <label className="side-search in-modal"><Search size={15} strokeWidth={1.75} /><input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Search friends" /></label>
        <div className="pick-list">
          {shown.map(u => (
            <button key={u.id} className={`pick-row ${picked.includes(u.id) ? 'is-on' : ''}`} onClick={() => flip(u.id)}>
              <Avatar id={u.id} size={32} status /><span>{u.name}</span><i className="check">{picked.includes(u.id) && <Check size={14} strokeWidth={3} />}</i>
            </button>
          ))}
          {!shown.length && <p className="muted pad">{friends.length ? 'Nobody with that name.' : 'Everyone you could add is already here, or you have no friends added yet.'}</p>}
        </div>
        <footer className="modal-foot">
          <span className="muted">{picked.length ? `${picked.length} picked` : ''}</span>
          <button className="btn ghost" onClick={close}>Cancel</button>
          <button className="btn primary" disabled={picked.length < min} onClick={() => { onDone(picked); close(); }}>{confirm}</button>
        </footer>
      </>}
    </Modal>
  );
}

export function NewGroup({ onClose }) {
  const [name, setName] = useState('');
  return (
    <PeoplePicker title="New group" confirm="Create group" min={0} onClose={onClose} onDone={async ids => {
      try { const { conv } = await post('/api/groups', { name, members: ids }); await refresh(); openConv(conv); } catch (e) { fail(e); }
    }}>
      <label className="field"><span>Group name <em>(optional)</em></span><input value={name} maxLength={64} onChange={e => setName(e.target.value)} placeholder="Friday night" /></label>
    </PeoplePicker>
  );
}

export function Lightbox() {
  const f = useStore(s => s.lightbox);
  useEffect(() => { if (!f) return; const k = e => e.key === 'Escape' && setState({ lightbox: null }); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [f]);
  return f ? <LightboxView f={f} /> : null;
}

function LightboxView({ f }) {
  const ref = useRef(null);
  useExitFade(ref);
  return (
    <div ref={ref} className="lightbox" onClick={() => setState({ lightbox: null })}>
      <img src={fileUrl(f.hash)} alt={f.name} width={f.w} height={f.h} onClick={e => e.stopPropagation()} />
      <div className="lightbox-bar" onClick={e => e.stopPropagation()}>
        <span>{f.name}</span>
        <a className="icon-btn" href={fileUrl(f.hash, true)} download={f.name} aria-label="Download"><Download size={18} /></a>
        <IconButton icon={X} label="Close" onClick={() => setState({ lightbox: null })} />
      </div>
    </div>
  );
}

export function IncomingCall() {
  const ringing = useStore(s => s.ringing);
  if (!ringing.length) return null;
  return <div className="ringing-stack">{ringing.map(id => <Ring key={id} id={id} />)}</div>;
}
function Ring({ id }) {
  const conv = useStore(s => s.convs.find(c => c.id === id));
  const caller = useStore(s => Object.keys(s.voice[id] || {}).find(u => u !== s.me.id));
  const busy = useStore(s => !!s.call);
  if (!conv || !caller) return null;
  const who = userById(caller).name;
  return (
    <div className="ringing" role="alertdialog" aria-label={`Incoming call from ${who}`}>
      <span className="ringing-face"><Avatar id={caller} size={44} /></span>
      <div className="ringing-text">
        <strong>{conv.kind === 'dm' ? who : convTitle(conv)}</strong>
        <span>{conv.kind === 'dm' ? (busy ? 'Calling you · you are in another call' : 'Incoming call') : `${who} started a call`}</span>
      </div>
      <button className="round-btn is-no" onClick={() => stopRinging(id)} aria-label="Decline"><PhoneOff size={18} /></button>
      <button className="round-btn is-yes" onClick={() => { openConv(id); join(id); }} aria-label={busy ? 'Leave your call and answer' : 'Accept'}><Phone size={18} /></button>
    </div>
  );
}

// First run: a name and, if they like, a photo.
export function Welcome() {
  const me = useStore(s => s.me);
  const [name, setName] = useState(me.name === 'Someone' ? '' : me.name);
  const [busy, setBusy] = useState(false);
  const input = useRef();
  const pick = async file => { setBusy(true); try { const f = await upload(await squareAvatar(file)); await post('/api/profile', { avatar: f.hash }); await refresh(); } catch (e) { fail(e); } setBusy(false); };
  const go = async e => { e.preventDefault(); if (!name.trim()) return; await post('/api/profile', { name: name.trim() }).catch(fail); localStorage.setItem('wolf.welcomed', '1'); await refresh(); setState({ welcomed: true }); };
  return (
    <div className="welcome">
      <form className="welcome-card" onSubmit={go}>
        <img className="welcome-art" src="/art/howl.webp" alt="" />
        <Wordmark big />
        <p className="welcome-lead">Chats and calls with your friends, straight between your computers. No account, no server.</p>
        <button type="button" className="welcome-photo" onClick={() => input.current.click()} disabled={busy} aria-label="Choose a profile photo">
          <Avatar id={me.id} size={96} /><span><Camera size={15} />{me.avatar ? 'Change photo' : 'Add a photo'}</span>
        </button>
        <input ref={input} type="file" accept="image/*" hidden onChange={e => e.target.files[0] && pick(e.target.files[0])} />
        <label className="field"><span>What should friends call you?</span><input autoFocus value={name} maxLength={32} onChange={e => setName(e.target.value)} placeholder="Your name" /></label>
        <button className="btn primary wide" disabled={!name.trim()}>Start</button>
      </form>
    </div>
  );
}

const SECTIONS = [['profile', 'Profile'], ['voice', 'Voice and video'], ['notify', 'Notifications'], ['keys', 'Keyboard'], ['network', 'Connection']];
export function Settings({ onClose }) {
  const [sec, setSec] = useState('profile');
  return (
    <Modal onClose={onClose} width={760} className="settings">
      {close => <div className="settings-grid">
        <nav className="settings-nav">
          <h2 className="display">Settings</h2>
          {SECTIONS.map(([k, l]) => <button key={k} className={`settings-tab ${sec === k ? 'is-current' : ''}`} onClick={() => setSec(k)}>{l}</button>)}
          <span className="grow" />
          <IconButton icon={X} label="Close" onClick={close} className="settings-close" />
        </nav>
        <div className="settings-body" key={sec}>
          {sec === 'profile' && <ProfileSettings />}
          {sec === 'voice' && <VoiceSettings />}
          {sec === 'notify' && <NotifySettings />}
          {sec === 'keys' && <KeySettings />}
          {sec === 'network' && <NetworkSettings />}
        </div>
      </div>}
    </Modal>
  );
}
const save = patch => post('/api/settings', patch).then(s => setState({ settings: s })).catch(fail);

function ProfileSettings() {
  const me = useStore(s => s.me);
  const [name, setName] = useState(me.name), [about, setAbout] = useState(me.about || '');
  const input = useRef();
  const pick = async file => { try { const f = await upload(await squareAvatar(file)); await post('/api/profile', { avatar: f.hash }); await refresh(); } catch (e) { fail(e); } };
  const commit = patch => post('/api/profile', patch).then(refresh, fail);
  const [copied, setCopied] = useState(false);
  return (
    <div className="settings-sec">
      <h3>Profile</h3>
      <div className="profile-edit">
        <button className="photo-edit" onClick={() => input.current.click()} aria-label="Change photo"><Avatar id={me.id} size={88} /><span><Camera size={14} />Change</span></button>
        <input ref={input} type="file" accept="image/*" hidden onChange={e => e.target.files[0] && pick(e.target.files[0])} />
        <div className="profile-fields">
          <label className="field"><span>Name</span><input value={name} maxLength={32} onChange={e => setName(e.target.value)} onBlur={() => name.trim() && name !== me.name && commit({ name })} /></label>
          <label className="field"><span>About</span><input value={about} maxLength={190} onChange={e => setAbout(e.target.value)} onBlur={() => about !== me.about && commit({ about })} placeholder="A line friends see on your profile" /></label>
        </div>
      </div>
      {me.avatar && <button className="btn ghost" onClick={() => commit({ avatar: null })}>Remove photo</button>}
      <label className="field"><span>Status</span>
        <div className="segmented">{[['online', 'Online'], ['idle', 'Away'], ['dnd', 'Do not disturb'], ['invisible', 'Invisible']].map(([k, l]) => <button key={k} className={me.status === k ? 'is-on' : ''} onClick={() => commit({ status: k })}>{l}</button>)}</div>
      </label>
      <label className="field"><span>Your friend code</span>
        <button className="code-box" onClick={() => navigator.clipboard.writeText(me.code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}><code>{me.code}</code><span className="code-copy">{copied ? <Check size={16} /> : <Copy size={16} />}{copied ? 'Copied' : 'Copy'}</span></button>
      </label>
    </div>
  );
}

function VoiceSettings() {
  const s = useStore(st => st.settings);
  const [devices, setDevices] = useState([]);
  const [level, setLevel] = useState(0);
  const [testing, setTesting] = useState(false);
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    const md = navigator.mediaDevices;
    if (!md) { setBlocked(true); return; }
    let alive = true;
    const read = () => md.enumerateDevices().then(d => alive && setDevices(d)).catch(() => {});
    // Browsers hide device names (and most devices) until the page may use them: ask once, then stop at once.
    const unlock = async () => {
      const d = await md.enumerateDevices().catch(() => []);
      if (d.some(x => x.label)) return read();
      for (const c of [{ audio: true }, { video: true }]) {
        try { (await md.getUserMedia(c)).getTracks().forEach(t => t.stop()); }
        catch (e) { if (c.audio && alive) setBlocked(true); }
      }
      read();
    };
    unlock();
    md.addEventListener('devicechange', read);
    return () => { alive = false; md.removeEventListener('devicechange', read); };
  }, []);
  useEffect(() => { navigator.mediaDevices?.enumerateDevices().then(setDevices).catch(() => {}); }, [testing]);
  useEffect(() => {
    if (!testing) return;
    let stream, ctx, raf;
    navigator.mediaDevices.getUserMedia({ audio: { deviceId: s.mic ? { ideal: s.mic } : undefined, noiseSuppression: s.noise !== false, echoCancellation: s.echo !== false } }).then(st => {
      stream = st; ctx = new AudioContext(); const an = ctx.createAnalyser(); an.fftSize = 512; ctx.createMediaStreamSource(st).connect(an);
      const buf = new Float32Array(512);
      const loop = () => { an.getFloatTimeDomainData(buf); let x = 0; for (const v of buf) x += v * v; setLevel(Math.min(1, Math.sqrt(x / buf.length) * 6)); raf = requestAnimationFrame(loop); };
      loop();
    }).catch(e => { fail(e); setTesting(false); });
    return () => { cancelAnimationFrame(raf); stream?.getTracks().forEach(t => t.stop()); ctx?.close(); };
  }, [testing, s.mic, s.noise, s.echo]);
  // Chromium on Windows adds "default" and "communications" entries that only point at a real device; show which one.
  const list = kind => devices.filter(d => d.kind === kind && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications');
  const defaultName = kind => devices.find(d => d.kind === kind && d.deviceId === 'default')?.label.replace(/^Default\s*-\s*/i, '');
  const select = (label, kind, key, after) => (
    <label className="field"><span>{label}</span>
      <select value={s[key] || ''} onChange={async e => { await save({ [key]: e.target.value }); after?.(e.target.value); }}>
        <option value="">{defaultName(kind) ? `System default (${defaultName(kind)})` : 'System default'}</option>
        {list(kind).map(d => <option key={d.deviceId} value={d.deviceId}>{d.label || 'Device'}</option>)}
      </select>
    </label>
  );
  return (
    <div className="settings-sec">
      <h3>Voice and video</h3>
      <div className="two">
        {select('Microphone', 'audioinput', 'mic', () => restartMic().catch(() => {}))}
        {select('Speaker', 'audiooutput', 'speaker', v => setOutput(v))}
      </div>
      {select('Camera', 'videoinput', 'camera')}
      <div className="mic-test">
        <button className="btn ghost" onClick={() => setTesting(t => !t)}><Mic size={16} />{testing ? 'Stop test' : 'Test microphone'}</button>
        <div className="meter"><i style={{ transform: `scaleX(${testing ? level : 0})` }} /></div>
      </div>
      <PushToTalk />
      <Toggle label="Noise suppression" hint="Cuts keyboard and fan noise." on={s.noise !== false} set={v => save({ noise: v }).then(() => restartMic().catch(() => {}))} />
      <Toggle label="Echo cancellation" hint="Keep on unless you use headphones and want full sound." on={s.echo !== false} set={v => save({ echo: v }).then(() => restartMic().catch(() => {}))} />
      <Toggle label="Automatic gain" hint="Evens out loud and quiet speech." on={s.agc !== false} set={v => save({ agc: v }).then(() => restartMic().catch(() => {}))} />
      {blocked
        ? <p className="fine">Wolf may not use your microphone here, so only the system default shows. Allow the microphone for this page, or open Wolf in your browser at {location.origin}.</p>
        : devices.length > 0 && !devices.some(d => d.label) && <p className="fine">Device names show after you allow the microphone once (test it above).</p>}
    </div>
  );
}

function PushToTalk() {
  const s = useStore(st => st.settings);
  const global = useStore(st => st.pttGlobal);
  const [rec, setRec] = useState(false);
  const set = patch => save(patch).then(syncPtt);
  useEffect(() => {
    if (!rec) return;
    setRecording(true);
    const done = code => { setRec(false); if (code) set({ pttKey: code, ptt: true }); };
    const key = e => { e.preventDefault(); e.stopPropagation(); done(e.code === 'Escape' ? null : e.code); };
    const mouse = e => { const c = mouseCode(e); if (c) { e.preventDefault(); done(c); } };
    const stop = e => e.preventDefault();
    window.addEventListener('keydown', key, true); window.addEventListener('mousedown', mouse, true); window.addEventListener('contextmenu', stop, true);
    return () => { setRecording(false); window.removeEventListener('keydown', key, true); window.removeEventListener('mousedown', mouse, true); window.removeEventListener('contextmenu', stop, true); };
  }, [rec]);
  const on = !!s.ptt;
  return (
    <>
      <div className="field"><span>Input mode</span>
        <div className="segmented">
          <button className={!on ? 'is-on' : ''} onClick={() => set({ ptt: false })}>Voice activity</button>
          <button className={on ? 'is-on' : ''} onClick={() => s.pttKey ? set({ ptt: true }) : setRec(true)}>Push to talk</button>
        </div>
      </div>
      {on && <div className="two">
        <div className="field"><span>Shortcut</span>
          <button className={`btn ghost ptt-key ${rec ? 'is-rec' : ''}`} onClick={() => setRec(r => !r)}>{rec ? 'Press a key or mouse button…' : pttName(s.pttKey)}</button>
        </div>
        <label className="field"><span>Release delay <em>{s.pttDelay ?? 200} ms</em></span>
          <input type="range" min="0" max="1000" step="20" value={s.pttDelay ?? 200} onChange={e => setState(st => ({ settings: { ...st.settings, pttDelay: Number(e.target.value) } }))} onPointerUp={e => set({ pttDelay: Number(e.target.value) })} onKeyUp={e => set({ pttDelay: Number(e.target.value) })} />
        </label>
      </div>}
      {on && <p className="fine">{global ? 'Works while Wolf is in the background too, also in games and other apps.' : 'Works while Wolf is in front. The background shortcut could not start on this computer.'} Side mouse buttons work as well.</p>}
      {!on && rec && <p className="fine">Press the key or mouse button you want to hold while talking. Escape cancels.</p>}
    </>
  );
}

function KeySettings() {
  const s = useStore(st => st.settings);
  const ptt = s.ptt && s.pttKey;
  const [rec, setRec] = useState(null);
  const set = (id, combo) => {
    const def = SHORTCUTS.find(x => x[0] === id)[2];
    const keys = { [id]: combo === def ? null : combo };
    // One combo does one thing: the action that had it loses it.
    if (combo) for (const [other] of SHORTCUTS) if (other !== id && comboOf(other) === combo) { keys[other] = ''; toast(`${SHORTCUTS.find(x => x[0] === other)[1]} has no shortcut now.`); }
    return save({ keys });
  };
  useEffect(() => {
    if (!rec) return;
    pauseKeys(true);
    const key = e => {
      e.preventDefault(); e.stopPropagation();
      if (e.code === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) return setRec(null);
      if ((e.code === 'Backspace' || e.code === 'Delete') && !e.ctrlKey && !e.altKey && !e.metaKey) { set(rec, ''); return setRec(null); }
      const combo = comboFromEvent(e); if (!combo) return;
      set(rec, combo); setRec(null);
    };
    window.addEventListener('keydown', key, true);
    return () => { pauseKeys(false); window.removeEventListener('keydown', key, true); };
  }, [rec]);
  return (
    <div className="settings-sec">
      <h3>Keyboard</h3>
      <p className="modal-text">Click a shortcut, then press the keys you want. Backspace removes it, Escape cancels. These work while Wolf is in front.{ptt ? ` Push to talk (${pttName(ptt)}) works everywhere.` : ' For a key that works in other apps too, turn on push to talk in Voice and video.'}</p>
      <div className="keys">
        {SHORTCUTS.map(([id, what, def]) => {
          const combo = comboOf(id), changed = combo !== def;
          return (
            <div key={id} className="keys-row">
              <span>{what}</span>
              <span className="keys-set">
                {changed && <button className="keys-reset" onClick={() => set(id, def)}>Reset</button>}
                <button className={`keys-btn ${rec === id ? 'is-rec' : ''}`} onClick={() => setRec(r => r === id ? null : id)} aria-label={`Change shortcut for ${what}`}>
                  {rec === id ? <em>Press keys…</em> : combo ? comboKeys(combo).map((k, i) => <kbd key={i}>{k}</kbd>) : <em>Not set</em>}
                </button>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function NotifySettings() {
  const s = useStore(st => st.settings);
  const [perm, setPerm] = useState(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);
  return (
    <div className="settings-sec">
      <h3>Notifications</h3>
      <Toggle label="Sounds" hint="A short tone for new messages and people joining calls." on={s.sounds !== false} set={v => save({ sounds: v })} />
      <Toggle label="Desktop notifications" hint="When Wolf is not in front." on={s.notify !== false} set={v => { save({ notify: v }); if (v && perm === 'default') Notification.requestPermission().then(setPerm); }} />
      {perm === 'denied' && <p className="fine">Notifications are blocked for this page.</p>}
      <p className="fine">Do not disturb (Profile) silences both.</p>
    </div>
  );
}

function NetworkSettings() {
  const s = useStore(st => st.settings);
  const peers = useStore(st => st.peers);
  const [turn, setTurn] = useState(s.ice?.[0] || { urls: '', username: '', credential: '' });
  return (
    <div className="settings-sec">
      <h3>Connection</h3>
      <p className="modal-text">Wolf finds friends on a public peer network by their key and connects straight to them, encrypted end to end. Right now you are connected to <b>{peers}</b> {peers === 1 ? 'friend' : 'friends'}.</p>
      <p className="modal-text">Calls go directly between computers too. On very strict networks (some offices, phone hotspots) a call may not connect; a TURN relay fixes that.</p>
      <div className="two">
        <label className="field"><span>TURN address</span><input value={turn.urls} placeholder="turn:relay.example.com:3478" onChange={e => setTurn({ ...turn, urls: e.target.value })} /></label>
        <label className="field"><span>User</span><input value={turn.username || ''} onChange={e => setTurn({ ...turn, username: e.target.value })} /></label>
      </div>
      <label className="field"><span>Password</span><input type="password" value={turn.credential || ''} onChange={e => setTurn({ ...turn, credential: e.target.value })} /></label>
      <button className="btn primary" onClick={() => save({ ice: turn.urls ? [turn] : [] }).then(() => toast('Saved. Used from the next call.'))}>Save</button>
    </div>
  );
}

function Toggle({ label, hint, on, set }) {
  return (
    <button className="toggle-row" role="switch" aria-checked={on} onClick={() => set(!on)}>
      <span><b>{label}</b>{hint && <em>{hint}</em>}</span><i className={`switch ${on ? 'is-on' : ''}`} />
    </button>
  );
}
export { getState };
