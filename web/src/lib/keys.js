// Keyboard shortcuts while Wolf is in front. Push to talk is separate (Settings > Voice and video) and also works in the background.
import { getState, openConv, openHome } from './store.js';
import { toggleMute, toggleDeaf, leave, join, stopRinging, toggleCamera } from './rtc.js';

const mac = /Mac/.test(navigator.platform);
export const MOD = mac ? '⌘' : 'Ctrl';
export const SHORTCUTS = [
  ['Mute or unmute', [MOD, 'Shift', 'M']],
  ['Deafen or undeafen', [MOD, 'Shift', 'D']],
  ['Camera on or off', [MOD, 'Shift', 'E']],
  ['Leave the call', [MOD, 'Shift', 'H']],
  ['Answer an incoming call', [MOD, 'Enter']],
  ['Decline an incoming call', ['Esc']],
  ['Find a chat', [MOD, 'K']],
  ['Previous or next chat', ['Alt', '↑ / ↓']],
  ['Friends', [MOD, 'Shift', 'F']],
  ['Settings', [MOD, ',']],
];

const typing = el => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
const modalOpen = () => !!document.querySelector('.modal-scrim:not(.is-closing), .lightbox, .menu');

function step(dir) {
  const convs = getState().convs; if (!convs.length) return;
  const cur = getState().view.kind === 'chat' ? convs.findIndex(c => c.id === getState().view.conv) : -1;
  const next = cur < 0 ? (dir > 0 ? 0 : convs.length - 1) : (cur + dir + convs.length) % convs.length;
  openConv(convs[next].id);
}

window.addEventListener('keydown', e => {
  const mod = mac ? e.metaKey : e.ctrlKey;
  const k = e.key.toLowerCase();
  const ring = getState().ringing[0];
  const run = fn => { e.preventDefault(); e.stopPropagation(); fn(); };
  if (mod && e.shiftKey && !e.altKey) {
    if (k === 'm') return run(toggleMute);
    if (k === 'd') return run(toggleDeaf);
    if (k === 'e') return run(() => toggleCamera());
    if (k === 'h') return run(() => leave());
    if (k === 'f') return run(() => openHome());
  }
  if (mod && !e.shiftKey && !e.altKey) {
    if (k === 'enter' && ring) return run(() => { openConv(ring); join(ring); });
    if (k === 'k') return run(() => { const i = document.querySelector('.side-search input'); i?.focus(); i?.select(); });
    if (k === ',') return run(() => window.dispatchEvent(new CustomEvent('wolf:settings')));
  }
  if (e.altKey && !mod && !e.shiftKey && (k === 'arrowup' || k === 'arrowdown')) return run(() => step(k === 'arrowup' ? -1 : 1));
  if (k === 'escape' && ring && !modalOpen() && !typing(document.activeElement)) return run(() => stopRinging(ring));
}, true);
