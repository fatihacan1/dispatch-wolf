// Push to talk while Wolf is not in front: a system-wide hook that reports only the one chosen key or mouse button.
// It runs only while the page asks for it (in a call, push to talk on) and is stopped as soon as it does not.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let hook = null, keys = null;
try { ({ uIOhook: hook, UiohookKey: keys } = require('uiohook-napi')); } catch { /* not built for this system: in-page keys still work */ }

// The page names keys the way the browser does (KeyboardEvent.code, or Mouse3..Mouse5).
const ALIAS = { ControlLeft: 'Ctrl', ControlRight: 'CtrlRight', AltLeft: 'Alt', AltRight: 'AltRight', ShiftLeft: 'Shift', ShiftRight: 'ShiftRight', MetaLeft: 'Meta', MetaRight: 'MetaRight' };
function target(code) {
  const mouse = /^Mouse(\d)$/.exec(code || '');
  if (mouse) return { mouse: Number(mouse[1]) };
  const name = ALIAS[code] || code?.replace(/^Key|^Digit/, '');
  return keys && name in keys ? { key: keys[name] } : null;
}

export function createPtt(onChange) {
  let want = null, down = false, started = false;
  const set = v => { if (v !== down) { down = v; onChange(v); } };
  const on = (match, value) => e => { if (want && match(e)) set(value); };
  const isKey = e => e.keycode === want.key;
  const isButton = e => e.button === want.mouse;
  if (hook) {
    hook.on('keydown', on(isKey, true)); hook.on('keyup', on(isKey, false));
    hook.on('mousedown', on(isButton, true)); hook.on('mouseup', on(isButton, false));
  }
  return {
    available: !!hook,
    watch(code) {
      want = code ? target(code) : null;
      set(false);
      if (!hook) return;
      try {
        if (want && !started) { hook.start(); started = true; }
        else if (!want && started) { hook.stop(); started = false; }
      } catch { want = null; }
    },
    stop() { if (started) try { hook.stop(); } catch {} started = false; },
  };
}
