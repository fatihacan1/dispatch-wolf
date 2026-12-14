// Calls: voice, camera and screen share straight between friends' browsers (WebRTC mesh).
// The Wolf node only carries the signalling messages over the encrypted peer connection.
import { getState, setState, wsSend, onSocket, convById, toast, userById } from './store.js';
import { sounds } from './sounds.js';

const ICE_DEFAULT = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }];
export const QUALITY = {
  '720p30': { width: 1280, height: 720, frameRate: 30, bitrate: 2_500_000, label: '720p · 30 fps' },
  '1080p30': { width: 1920, height: 1080, frameRate: 30, bitrate: 4_500_000, label: '1080p · 30 fps' },
  '1080p60': { width: 1920, height: 1080, frameRate: 60, bitrate: 8_000_000, label: '1080p · 60 fps' },
  '1440p60': { width: 2560, height: 1440, frameRate: 60, bitrate: 12_000_000, label: '1440p · 60 fps' },
};

let call = null; // { conv, peers: Map, local: {mic, cam, screen}, ... }
// Dispatch keeps one Wolf page loaded per project tab, all on the same node. Only one of them holds the
// call (its media and connections); the node routes call signals to that one, by this id.
export const PAGE = Math.random().toString(36).slice(2, 10);
const rand = () => Math.random().toString(36).slice(2, 10);
let watchdog = null;
const volumes = JSON.parse(localStorage.getItem('wolf.volumes') || '{}');

// ---------- public ----------
export const inCall = conv => !!call && (!conv || call.conv === conv);
export async function join(conv) {
  if (call?.conv === conv) return;
  if (call) leave(true);
  const s = getState().settings;
  call = { conv, peers: new Map(), local: { mic: null, cam: null, screen: null }, mic: true, deaf: false, since: Date.now(), quality: '1080p30' };
  publish();
  stopRinging(conv);
  try { call.local.mic = await navigator.mediaDevices.getUserMedia({ audio: micConstraints(s) }); }
  catch (e) { call.mic = false; toast(`No microphone: ${e.message}. You joined listening only.`, 'error'); }
  if (!call || call.conv !== conv) { call?.local.mic?.getTracks().forEach(t => t.stop()); return; }
  if (call.local.mic) { applyMic(); watchLevel(getState().me.id, call.local.mic); for (const p of call.peers.values()) if (!p.senders.mic) attach(p, 'mic', call.local.mic); }
  // Taking the call (also from another page that held it). The node must know before push to talk is set up.
  call.ready = true; sendState(true); syncPtt();
  watchdog ||= setInterval(check, 2000);
  sounds.join(); sync(); publish();
}
export function leave(silent) {
  if (!call) return;
  const c = drop();
  wsSend({ t: 'voice', conv: c.conv, page: PAGE, state: null });
  wsSend({ t: 'ptt', key: null });
  if (!silent) sounds.leave();
}
// Leave a call that another page is holding.
export const leaveElsewhere = () => wsSend({ t: 'call.cmd', cmd: 'leave' });
// Close this page's side of the call without telling anyone.
function drop() {
  const c = call; call = null; queues.clear();
  for (const p of c.peers.values()) closePeer(p);
  for (const s of Object.values(c.local)) s?.getTracks().forEach(t => t.stop());
  for (const m of meters.values()) m.src.disconnect(); meters.clear();
  setState({ call: null });
  ringSound();
  return c;
}
export function toggleMute() {
  if (!call) return;
  if (call.deaf) { call.deaf = false; applyDeaf(); }
  call.mic = !call.mic;
  applyMic();
  call.mic ? sounds.unmute() : sounds.mute();
  sendState(); publish();
}
export function toggleDeaf() {
  if (!call) return;
  call.deaf = !call.deaf;
  if (call.deaf) { call.wasMic = call.mic; call.mic = false; } else call.mic = call.wasMic ?? true;
  applyMic();
  applyDeaf(); call.deaf ? sounds.mute() : sounds.unmute();
  sendState(); publish();
}
export async function toggleCamera() {
  if (!call) return;
  if (call.local.cam) { stopLocal('cam'); return; }
  try {
    const s = getState().settings;
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 }, deviceId: s.camera ? { ideal: s.camera } : undefined } });
    if (!call) return stream.getTracks().forEach(t => t.stop());
    call.local.cam = stream; addLocal('cam', stream);
  } catch (e) { toast(`Camera: ${e.message}`, 'error'); }
}
// media: a second place to ask from. A click in the pop-out window does not count as a click on this page,
// so when the browser refuses here, that window asks (and the share lives as long as it does).
export async function startScreen({ quality = '1080p30', audio = false, media } = {}) {
  if (!call) return;
  const q = QUALITY[quality] || QUALITY['1080p30'];
  try {
    const want = { video: { width: { ideal: q.width }, height: { ideal: q.height }, frameRate: { ideal: q.frameRate } }, audio };
    let from = navigator.mediaDevices;
    const stream = await from.getDisplayMedia(want).catch(e => { if (e.name !== 'InvalidStateError' || !media || media === from) throw e; from = media; return from.getDisplayMedia(want); });
    stream.from = from;
    if (!call) return stream.getTracks().forEach(t => t.stop());
    if (call.local.screen) stopLocal('screen', true);
    stream.getVideoTracks().forEach(t => { t.contentHint = q.frameRate >= 60 ? 'motion' : 'detail'; t.onended = () => stopLocal('screen'); });
    call.quality = quality; call.local.screen = stream; addLocal('screen', stream);
  } catch (e) { if (e.name !== 'NotAllowedError') toast(`Screen share: ${e.message}`, 'error'); }
}
export const stopScreen = () => call?.local.screen && stopLocal('screen');
export function setVolume(user, v) {
  volumes[user] = v; localStorage.setItem('wolf.volumes', JSON.stringify(volumes));
  for (const p of call?.peers.values() || []) if (p.id === user) for (const a of p.audio.values()) a.volume = Math.min(1, v);
}
export const volumeOf = user => volumes[user] ?? 1;
export async function setOutput(deviceId) { for (const p of call?.peers.values() || []) for (const a of p.audio.values()) await a.setSinkId?.(deviceId || '').catch(() => {}); }
export async function restartMic() {
  if (!call?.local.mic) return;
  const fresh = await navigator.mediaDevices.getUserMedia({ audio: micConstraints(getState().settings) });
  const track = fresh.getAudioTracks()[0]; track.enabled = micOpen();
  for (const p of call.peers.values()) for (const s of p.senders.mic || []) await s.replaceTrack(track).catch(() => {});
  call.local.mic.getTracks().forEach(t => t.stop());
  call.local.mic = fresh; meters.get(getState().me.id)?.src.disconnect(); meters.delete(getState().me.id); watchLevel(getState().me.id, fresh);
}

// ---------- push to talk ----------
// With push to talk on, the microphone only sends while the chosen key or mouse button is held.
// Keys are caught here while Wolf is in front, and by the Wolf node system-wide while it is not.
const pttOn = () => { const s = getState().settings || {}; return !!(s.ptt && s.pttKey); };
const micOpen = () => !!call && call.mic && (!pttOn() || !!call.talk);
function applyMic() { call?.local.mic?.getAudioTracks().forEach(t => { t.enabled = micOpen(); }); }
let releaseTimer = null;
function setTalk(down) {
  if (!call || !pttOn()) return;
  clearTimeout(releaseTimer);
  if (!down) { releaseTimer = setTimeout(() => setTalk2(false), getState().settings.pttDelay ?? 200); return; }
  setTalk2(true);
}
function setTalk2(v) { if (!call || !!call.talk === v) return; call.talk = v; applyMic(); publish(); }
// Call when push to talk settings change, or a call starts or ends.
export function syncPtt() {
  if (call) { if (!pttOn()) call.talk = false; applyMic(); publish(); }
  wsSend({ t: 'ptt', key: call && pttOn() ? getState().settings.pttKey : null });
}
export const pttName = code => !code ? 'Not set' : code.startsWith('Mouse') ? `Mouse button ${code.slice(5)}`
  : code.replace(/^Key|^Digit/, '').replace(/^Control/, 'Ctrl ').replace(/^Alt/, 'Alt ').replace(/^Shift/, 'Shift ').replace(/^Meta/, 'Win ').replace(/Left$/, 'left').replace(/Right$/, 'right').replace(/^Numpad/, 'Num ').trim();
export const mouseCode = e => ({ 1: 'Mouse3', 3: 'Mouse4', 4: 'Mouse5' })[e.button];
let recording = false;
export const setRecording = v => { recording = v; };
const local = down => e => {
  if (recording || !call || !pttOn()) return;
  const code = e.type.startsWith('mouse') ? mouseCode(e) : e.code;
  if (code !== getState().settings.pttKey) return;
  if (e.type === 'keydown' && e.repeat) return;
  setTalk(down);
};
window.addEventListener('keydown', local(true)); window.addEventListener('keyup', local(false));
window.addEventListener('mousedown', local(true)); window.addEventListener('mouseup', local(false));
window.addEventListener('blur', () => { if (!getState().pttGlobal) setTalk(false); });

// ---------- internals ----------
function micConstraints(s) {
  return { deviceId: s.mic ? { ideal: s.mic } : undefined, echoCancellation: s.echo !== false, noiseSuppression: s.noise !== false, autoGainControl: s.agc !== false, channelCount: 1 };
}
// claim: this page takes the call over. Without it the node only accepts the state if no other page has the call.
function sendState(claim) { if (call?.ready) wsSend({ t: 'voice', conv: call.conv, page: PAGE, claim: !!claim, state: { mic: call.mic, deaf: call.deaf, cam: !!call.local.cam, screen: !!call.local.screen, since: call.since } }); }
// Every signal names the connection it comes from and the one it is meant for, so leftovers of a replaced one are dropped.
function signal(p, data) { if (call?.peers.get(p.id) === p) wsSend({ t: 'rtc', conv: call.conv, to: p.id, data: { ...data, cid: p.cid, for: p.rcid || undefined } }); }
function kinds() { const k = {}; for (const [kind, s] of Object.entries(call.local)) if (s) k[s.id] = kind; return k; }

// Everyone else in this chat's call gets a connection; people who left lose theirs.
function sync() {
  if (!call) return;
  const me = getState().me.id;
  const here = Object.keys(getState().voice[call.conv] || {}).filter(u => u !== me);
  let changed = false;
  for (const id of here) if (!call.peers.has(id)) { makePeer(id); changed = true; }
  for (const [id, p] of call.peers) {
    if (here.includes(id)) { p.orphan = false; continue; }
    // Only the link between the nodes is gone while the sound still comes through: keep talking.
    if (p.orphan && p.pc.connectionState === 'connected') continue;
    closePeer(p); call.peers.delete(id); changed = true;
  }
  if (changed) publish();
}

function makePeer(id, { tries = 0, rcid = null } = {}) {
  const s = getState().settings;
  const pc = new RTCPeerConnection({ iceServers: [...ICE_DEFAULT, ...(s.ice || [])] });
  const p = { id, pc, cid: rand(), rcid, tries, downSince: Date.now(), nudged: 0, wasUp: false, polite: getState().me.id > id, makingOffer: false, ignoreOffer: false, kinds: {}, streams: {}, senders: {}, audio: new Map(), state: 'connecting' };
  call.peers.set(id, p);
  // Only one side makes the first offer. When both do, the one that takes its own back gathers no ICE
  // candidates in Chromium and the call sits on "connecting". Later changes may come from either side.
  pc.onnegotiationneeded = async () => {
    if (p.polite && !pc.remoteDescription) return;
    try { p.makingOffer = true; await pc.setLocalDescription(); signal(p, { desc: pc.localDescription, kinds: kinds() }); }
    catch {} finally { p.makingOffer = false; }
  };
  pc.onicecandidate = e => e.candidate && signal(p, { cand: e.candidate });
  pc.onconnectionstatechange = () => {
    p.state = pc.connectionState;
    if (p.state === 'connected') { p.wasUp = true; p.tries = 0; p.downSince = 0; }
    else p.downSince ||= Date.now();
    // One side restarts at once; the other only if that does not help (the watchdog), so they do not collide.
    if (p.state === 'failed' && !p.polite) pc.restartIce();
    publish();
  };
  pc.ontrack = e => {
    const stream = e.streams[0]; if (!stream) return;
    const kind = p.kinds[stream.id] || (e.track.kind === 'audio' ? 'mic' : 'cam');
    p.streams[kind] = stream;
    if (e.track.kind === 'audio') playAudio(p, stream, kind);
    const gone = () => {
      if (stream.getTracks().some(t => t.readyState === 'live' && !t.muted)) return;
      if (p.streams[kind] === stream) delete p.streams[kind];
      publish();
    };
    e.track.onended = gone; e.track.onmute = gone; e.track.onunmute = () => { p.streams[kind] = stream; publish(); };
    stream.onremovetrack = gone;
    publish();
  };
  signal(p, { kinds: kinds() });
  for (const [kind, stream] of Object.entries(call.local)) if (stream) attach(p, kind, stream);
  // The offering side asks to hear them even when it has no microphone itself.
  if (!p.polite && !call.local.mic) pc.addTransceiver('audio', { direction: 'recvonly' });
  return p;
}
function attach(p, kind, stream) {
  p.senders[kind] = stream.getTracks().map(t => p.pc.addTrack(t, stream));
  if (kind === 'screen') tuneScreen(p);
}
async function tuneScreen(p) {
  const q = QUALITY[call?.quality] || QUALITY['1080p30'];
  for (const s of p.senders.screen || []) {
    if (s.track?.kind !== 'video') continue;
    const params = s.getParameters(); params.encodings = params.encodings?.length ? params.encodings : [{}];
    params.encodings[0].maxBitrate = q.bitrate; params.encodings[0].maxFramerate = q.frameRate;
    params.degradationPreference = q.frameRate >= 60 ? 'maintain-framerate' : 'maintain-resolution';
    await s.setParameters(params).catch(() => {});
  }
}
function addLocal(kind, stream) {
  for (const p of call.peers.values()) { signal(p, { kinds: kinds() }); attach(p, kind, stream); }
  sendState(); publish();
}
function stopLocal(kind, keepState) {
  if (!call?.local[kind]) return;
  call.local[kind].getTracks().forEach(t => t.stop());
  for (const p of call.peers.values()) { for (const s of p.senders[kind] || []) { try { p.pc.removeTrack(s); } catch {} } delete p.senders[kind]; }
  call.local[kind] = null;
  if (!keepState) { sendState(); publish(); }
}
// Start over with one person; they see the new connection id and start over too.
function replace(p, tries) { closePeer(p); call.peers.delete(p.id); makePeer(p.id, { tries }); publish(); }

// Runs through the call: connections that did not come through or dropped (sleep, network change, a lost
// signal) are repeated, restarted or rebuilt until they are back.
function check() {
  if (!call) { clearInterval(watchdog); watchdog = null; return; }
  if (!call.ready) return;
  sync();
  const now = Date.now();
  for (const p of [...call.peers.values()]) {
    for (const a of p.audio.values()) if (a.paused && a.srcObject) a.play().catch(() => {});
    const state = p.pc.connectionState;
    if (state === 'connected') continue;
    const down = now - (p.downSince ||= now);
    // The impolite side rebuilds first; the other one only if that did not happen.
    if (down > (p.wasUp ? 10000 : 12000) + (p.polite ? 6000 : 0) && (p.tries < 3 || down > 60000)) { replace(p, p.tries + 1); continue; }
    if (now - p.nudged < 5000) continue;
    if (p.pc.signalingState === 'have-local-offer') { if (down > 4000) { p.nudged = now; signal(p, { desc: p.pc.localDescription, kinds: kinds() }); } }
    else if (state === 'failed' || (state === 'disconnected' && down > (p.polite ? 9000 : 4000))) { p.nudged = now; p.pc.restartIce(); }
  }
  if (audioCtx?.state === 'suspended') audioCtx.resume();
  // The microphone itself can end (device unplugged, sleep): open it again.
  if (call.local.mic?.getAudioTracks()[0]?.readyState === 'ended' && !call.reopening) {
    const c = call; c.reopening = true; restartMic().catch(() => {}).finally(() => { c.reopening = false; });
  }
}
function closePeer(p) {
  try { p.pc.close(); } catch {}
  for (const a of p.audio.values()) { a.srcObject = null; a.remove(); }
  meters.get(p.id)?.src.disconnect(); meters.delete(p.id);
}
function playAudio(p, stream, kind) {
  let a = p.audio.get(kind);
  if (!a) { a = document.createElement('audio'); a.autoplay = true; a.style.display = 'none'; document.body.append(a); p.audio.set(kind, a); }
  a.srcObject = stream; a.volume = Math.min(1, volumeOf(p.id)); a.muted = !!call?.deaf;
  const out = getState().settings.speaker; if (out) a.setSinkId?.(out).catch(() => {});
  a.play().catch(() => {});
  if (kind === 'mic') { meters.get(p.id)?.src.disconnect(); watchLevel(p.id, stream); }
}
function applyDeaf() { for (const p of call?.peers.values() || []) for (const a of p.audio.values()) a.muted = call.deaf; }

// Signals from one person are handled strictly in order: a candidate must never be added before the offer it belongs to.
const queues = new Map();
function onSignal(m) {
  if (!call || call.conv !== m.conv) return;
  const q = (queues.get(m.from) || Promise.resolve()).then(() => handleSignal(m));
  queues.set(m.from, q);
}
async function handleSignal({ conv, from, data }) {
  if (!call || call.conv !== conv) return;
  let p = call.peers.get(from);
  // A friend who has not updated yet asks for a fresh connection this way.
  if (data.reset && p) { closePeer(p); call.peers.delete(from); p = null; }
  // Meant for a connection I have replaced since.
  if (data.for && data.for !== p?.cid) return;
  // They started over (their page, their network, a rebuild): a connection that already talked to the old one cannot go on.
  if (p && data.cid && p.rcid && data.cid !== p.rcid && p.pc.remoteDescription) { closePeer(p); call.peers.delete(from); p = null; publish(); }
  if (!p) p = makePeer(from, { rcid: data.cid });
  else if (data.cid) p.rcid = data.cid;
  try {
    if (data.kinds) { p.kinds = { ...p.kinds, ...data.kinds }; for (const [sid, kind] of Object.entries(data.kinds)) for (const [k, st] of Object.entries(p.streams)) if (st.id === sid && k !== kind) { p.streams[kind] = st; delete p.streams[k]; } publish(); }
    if (data.desc) {
      // A repeated answer that already arrived.
      if (data.desc.type === 'answer' && p.pc.signalingState !== 'have-local-offer') return;
      const collision = data.desc.type === 'offer' && (p.makingOffer || p.pc.signalingState !== 'stable');
      p.ignoreOffer = !p.polite && collision;
      if (p.ignoreOffer) return;
      await p.pc.setRemoteDescription(data.desc);
      if (data.desc.type === 'offer') { await p.pc.setLocalDescription(); signal(p, { desc: p.pc.localDescription, kinds: kinds() }); }
    } else if (data.cand) {
      try { await p.pc.addIceCandidate(data.cand); } catch (e) { if (!p.ignoreOffer) throw e; }
    }
  } catch (e) { console.warn('rtc', e); }
}

// ---------- who is speaking ----------
let audioCtx = null; const meters = new Map(); let meterTimer = null;
function watchLevel(user, stream) {
  try {
    audioCtx ||= new AudioContext();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const src = audioCtx.createMediaStreamSource(stream);
    const an = audioCtx.createAnalyser(); an.fftSize = 512; src.connect(an);
    meters.set(user, { src, an, buf: new Float32Array(512), hold: 0 });
    meterTimer ||= setInterval(measure, 90);
  } catch {}
}
function measure() {
  if (!call) { clearInterval(meterTimer); meterTimer = null; return; }
  const me = getState().me.id; const now = Date.now();
  const speaking = {}; let changed = false;
  for (const [user, m] of meters) {
    m.an.getFloatTimeDomainData(m.buf);
    let sum = 0; for (const v of m.buf) sum += v * v;
    const rms = Math.sqrt(sum / m.buf.length);
    const muted = user === me ? !call.mic : getState().voice[call.conv]?.[user]?.mic === false;
    if (rms > 0.018 && !muted) m.hold = now + 280;
    speaking[user] = m.hold > now;
  }
  const prev = getState().call?.speaking || {};
  for (const k of new Set([...Object.keys(prev), ...Object.keys(speaking)])) if (!!prev[k] !== !!speaking[k]) changed = true;
  if (changed) setState(s => ({ call: s.call ? { ...s.call, speaking } : null }));
}

// The page reads the call from the store.
function publish() {
  if (!call) return setState({ call: null });
  const peers = {};
  for (const [id, p] of call.peers) peers[id] = { state: p.state, cam: p.streams.cam || null, screen: p.streams.screen || null };
  setState(s => ({ call: { conv: call.conv, mic: call.mic, deaf: call.deaf, cam: call.local.cam, screen: call.local.screen, quality: call.quality, since: call.since, ptt: pttOn(), talk: !!call.talk, peers, speaking: s.call?.speaking || {} } }));
}

// ---------- wiring ----------
// Incoming calls: one card per chat that is calling me (two friends can call at once).
const ringTimers = new Map();
function ringSound() {
  const r = getState().ringing;
  // The tone plays only while I am not in a call and a DM is calling; a group or a second call just shows its card.
  if (!call && r.some(id => convById(id)?.kind === 'dm') && getState().me?.status !== 'dnd') sounds.ring(); else sounds.stopRing();
}
function startRinging(conv) {
  if (getState().ringing.includes(conv)) return;
  setState(s => ({ ringing: [...s.ringing, conv] }));
  if (convById(conv)?.kind !== 'dm' && !call) sounds.join();
  ringSound();
  clearTimeout(ringTimers.get(conv)); ringTimers.set(conv, setTimeout(() => stopRinging(conv), 32000));
}
export function stopRinging(conv) {
  const list = getState().ringing;
  const left = conv ? list.filter(id => id !== conv) : [];
  for (const id of conv ? [conv] : list) { clearTimeout(ringTimers.get(id)); ringTimers.delete(id); }
  if (left.length !== list.length) setState({ ringing: left });
  ringSound();
}
onSocket(m => {
  if (m.t === 'rtc') onSignal(m);
  if (m.t === 'ptt') return setTalk(m.down);
  // The node is back (restart, sleep): say again that I am in the call, and hold on to connections that still work.
  if (m.t === 'open') { for (const p of call?.peers.values() || []) p.orphan = true; sendState(); return syncPtt(); }
  // Another page took the call over, or asks this one to end it.
  if (m.t === 'taken') { if (call) drop(); return; }
  if (m.t === 'call.cmd' && m.cmd === 'leave') return leave();
  if (m.t !== 'voice') return;
  const me = getState().me?.id;
  if (call && m.conv === call.conv) {
    if (m.from && m.from !== me && (m.joined || m.left)) (m.joined ? sounds.join : sounds.leave)();
    const lost = m.lost && call.peers.get(m.lost); if (lost) lost.orphan = true;
    // The node no longer lists me although this page is in the call: put me back.
    if (!m.voice[call.conv]?.[me] && (!m.holder || m.holder === PAGE)) sendState();
  }
  if (call) sync();
  // Someone started a call in a chat I am in, and I am not in it: ring.
  const conv = convById(m.conv);
  const others = Object.keys(m.voice[m.conv] || {}).filter(u => u !== me);
  if (m.joined && m.from !== me && call?.conv !== m.conv && conv && others.length === 1 && getState().me?.status !== 'dnd') startRinging(m.conv);
  // A ringing chat stops ringing when the caller gives up, or when I answered (here or on another Wolf page).
  for (const id of getState().ringing) {
    const here = m.voice[id] || {};
    if (here[me] || !Object.keys(here).some(u => u !== me)) stopRinging(id);
  }
});
window.addEventListener('beforeunload', () => leave(true));
export const describePeer = id => userById(id).name;
