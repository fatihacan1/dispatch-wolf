// Keyboard shortcuts while Wolf is in front; each can be changed in Settings > Keyboard.
// Push to talk is separate (Settings > Voice and video) and also works in the background.
import { getState, openConv, openHome } from './store.js';
import { toggleMute, toggleDeaf, leave, join, stopRinging, toggleCamera } from './rtc.js';

const mac = /Mac/.test(navigator.platform);
const M = mac ? 'Meta' : 'Ctrl';
// id, what it does, default combo (modifiers in the order Ctrl, Alt, Shift, Meta, then the key's code name).
export const SHORTCUTS = [
  ['mute', 'Mute or unmute', `${M}+Shift+M`],
  ['deafen', 'Deafen or undeafen', `${M}+Shift+D`],
  ['camera', 'Camera on or off', `${M}+Shift+E`],
  ['leave', 'Leave the call', `${M}+Shift+H`],
  ['answer', 'Answer an incoming call', `${M}+Enter`],
  ['decline', 'Decline an incoming call', 'Escape'],
  ['find', 'Find a chat', `${M}+K`],
  ['prev', 'Previous chat', 'Alt+ArrowUp'],
  ['next', 'Next chat', 'Alt+ArrowDown'],
  ['friends', 'Friends', `${M}+Shift+F`],
  ['settings', 'Settings', `${M}+Comma`],
];
export const comboOf = id => getState().settings?.keys?.[id] ?? SHORTCUTS.find(s => s[0] === id)[2];

const MODS = new Set(['ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'ShiftLeft', 'ShiftRight', 'MetaLeft', 'MetaRight']);
// The combo a key press makes, or null while only modifiers are down.
export function comboFromEvent(e) {
  if (MODS.has(e.code) || !e.code) return null;
  const key = e.code.replace(/^Key|^Digit/, '');
  return [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Meta', key].filter(Boolean).join('+');
}
const NAMES = { Ctrl: 'Ctrl', Meta: mac ? '⌘' : 'Win', Escape: 'Esc', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Minus: '-', Equal: '=', Backquote: '`', Space: 'Space' };
export const comboKeys = combo => combo ? combo.split('+').map(k => NAMES[k] || k.replace(/^Numpad/, 'Num ')) : [];

const typing = el => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
const modalOpen = () => !!document.querySelector('.modal-scrim:not(.is-closing), .lightbox, .menu');
let paused = false;
export const pauseKeys = v => { paused = v; };

function step(dir) {
  const convs = getState().convs; if (!convs.length) return;
  const cur = getState().view.kind === 'chat' ? convs.findIndex(c => c.id === getState().view.conv) : -1;
  const next = cur < 0 ? (dir > 0 ? 0 : convs.length - 1) : (cur + dir + convs.length) % convs.length;
  openConv(convs[next].id);
}
const ring = () => getState().ringing[0];
const ACTIONS = {
  mute: () => toggleMute(), deafen: () => toggleDeaf(), camera: () => toggleCamera(), leave: () => leave(),
  answer: () => { const r = ring(); if (!r) return false; openConv(r); join(r); },
  decline: () => { const r = ring(); if (!r || modalOpen() || typing(document.activeElement)) return false; stopRinging(r); },
  find: () => { const i = document.querySelector('.side-search input'); i?.focus(); i?.select(); },
  prev: () => step(-1), next: () => step(1), friends: () => openHome(),
  settings: () => window.dispatchEvent(new CustomEvent('wolf:settings')),
};

window.addEventListener('keydown', e => {
  if (paused) return;
  const combo = comboFromEvent(e); if (!combo) return;
  // A plain key (no Ctrl, Alt or Meta) never fires while typing, so letters still type.
  const plain = !/(^|\+)(Ctrl|Alt|Meta)\+/.test(combo);
  for (const [id] of SHORTCUTS) {
    if (comboOf(id) !== combo) continue;
    if (plain && id !== 'decline' && typing(e.target)) return;
    if (ACTIONS[id]() === false) return;
    e.preventDefault(); e.stopPropagation();
    return;
  }
}, true);
