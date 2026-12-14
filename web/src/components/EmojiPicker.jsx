import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

let loaded = null;
const load = () => (loaded ||= Promise.all([import('emoji-mart'), import('@emoji-mart/data')]).then(([m, d]) => ({ Picker: m.Picker, data: d.default })));

// Emoji picker anchored to a rect; closes on pick, outside click or Escape.
export function EmojiPicker({ anchor, onPick, onClose }) {
  const host = useRef();
  const [pos, setPos] = useState(null);
  useEffect(() => {
    let picker; let alive = true;
    load().then(({ Picker, data }) => {
      if (!alive) return;
      picker = new Picker({ data, theme: 'dark', previewPosition: 'none', skinTonePosition: 'search', navPosition: 'bottom', perLine: 9, maxFrequentRows: 2, emojiSize: 22, emojiButtonSize: 34, onEmojiSelect: e => { onPick(e.native); onClose(); } });
      host.current?.append(picker);
    });
    return () => { alive = false; picker?.remove(); };
  }, []);
  useLayoutEffect(() => {
    const W = 352, H = 380;
    const x = Math.max(8, Math.min(anchor.right - W, innerWidth - W - 8));
    const y = anchor.top - H - 8 > 8 ? anchor.top - H - 8 : Math.min(anchor.bottom + 8, innerHeight - H - 8);
    setPos({ x, y });
  }, [anchor]);
  useEffect(() => {
    const off = e => { if (!host.current?.contains(e.target)) onClose(); };
    const key = e => e.key === 'Escape' && onClose();
    setTimeout(() => window.addEventListener('mousedown', off), 0);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('mousedown', off); window.removeEventListener('keydown', key); };
  }, []);
  return createPortal(<div ref={host} className="emoji-pop" style={{ left: pos?.x, top: pos?.y }} />, document.body);
}

export const QUICK = ['👍', '❤️', '😂', '🔥', '😮', '😢'];
