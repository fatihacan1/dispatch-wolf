// Interface sounds, synthesised so nothing has to be downloaded.
let ctx = null;
const ac = () => (ctx ||= new (window.AudioContext || window.webkitAudioContext)());

function tone(freqs, { dur = 0.12, gap = 0.07, type = 'sine', vol = 0.12, attack = 0.008 } = {}) {
  try {
    const a = ac(); if (a.state === 'suspended') a.resume();
    let t = a.currentTime + 0.01;
    for (const f of freqs) {
      const o = a.createOscillator(), g = a.createGain();
      o.type = type; o.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(a.destination); o.start(t); o.stop(t + dur + 0.02);
      t += gap;
    }
  } catch {}
}

let ringTimer = null;
export const sounds = {
  message: () => tone([880, 1318.5], { dur: 0.16, gap: 0.06, vol: 0.07 }),
  join: () => tone([523.25, 659.25, 783.99], { dur: 0.18, gap: 0.07, vol: 0.08, type: 'triangle' }),
  leave: () => tone([783.99, 659.25, 523.25], { dur: 0.18, gap: 0.07, vol: 0.08, type: 'triangle' }),
  mute: () => tone([392], { dur: 0.1, vol: 0.08, type: 'triangle' }),
  unmute: () => tone([587.33], { dur: 0.1, vol: 0.08, type: 'triangle' }),
  ring() {
    if (ringTimer) return;
    const once = () => tone([659.25, 830.61, 659.25, 830.61], { dur: 0.22, gap: 0.16, vol: 0.09, type: 'sine' });
    once(); ringTimer = setInterval(once, 2200);
  },
  stopRing() { clearInterval(ringTimer); ringTimer = null; },
};
