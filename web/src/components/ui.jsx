import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { userById, useStore, getState } from '../lib/store.js';

// Solid swatches for people without a photo (white initials on a full colour, never a tint).
const SWATCH = ['#7A4E3A', '#3E5C76', '#5B4B8A', '#2F6B5A', '#8A3F55', '#6B6130', '#4A5568', '#7B5230'];
const swatch = id => SWATCH[parseInt(id?.slice(0, 6) || '0', 16) % SWATCH.length];
export const initials = name => (name || '?').trim().split(/\s+/).slice(0, 2).map(w => [...w][0]).join('').toUpperCase();

export function Avatar({ id, size = 32, status, speaking, className = '' }) {
  const u = useStore(() => userById(id));
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [u.avatar]);
  const st = status === true ? (u.online ? u.status : 'offline') : status;
  return (
    <span className={`avatar ${speaking ? 'is-speaking' : ''} ${className}`} style={{ '--s': `${size}px` }}>
      {u.avatar && !broken
        ? <img src={`/api/files/${u.avatar}`} alt="" width={size} height={size} draggable={false} onError={() => setBroken(true)} />
        : <span className="avatar-fallback" style={{ background: swatch(id) }}>{initials(u.name)}</span>}
      {st && <i className={`presence is-${st}`} />}
    </span>
  );
}

export function GroupAvatar({ conv, size = 32 }) {
  const me = useStore(s => s.me?.id);
  const others = conv.members.filter(m => m !== me);
  const [a, b] = others.length ? others : [me];
  if (!b) return <Avatar id={a} size={size} />;
  return (
    <span className="group-avatar" style={{ '--s': `${size}px` }}>
      <Avatar id={a} size={Math.round(size * 0.72)} className="ga-back" />
      <Avatar id={b} size={Math.round(size * 0.72)} className="ga-front" />
    </span>
  );
}

export function IconButton({ icon: Icon, label, onClick, active, danger, size = 18, className = '', ...rest }) {
  return (
    <button type="button" className={`icon-btn ${active ? 'is-active' : ''} ${danger ? 'is-danger' : ''} ${className}`} aria-label={label} data-tip={label} onClick={onClick} {...rest}>
      <Icon size={size} strokeWidth={1.75} />
    </button>
  );
}

// However a layer goes away (close button, Escape, Cancel, Save), a copy of it fades out in its place.
export function useExitFade(ref) {
  useLayoutEffect(() => () => {
    const node = ref.current;
    if (!node?.isConnected || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const ghost = node.cloneNode(true);
    ghost.classList.add('is-closing'); ghost.setAttribute('aria-hidden', 'true'); ghost.inert = true;
    document.body.appendChild(ghost);
    setTimeout(() => ghost.remove(), 220);
  }, []);
}

export function Modal({ title, onClose, children, width = 440, className = '' }) {
  const ref = useRef(null);
  const close = () => onClose();
  useEffect(() => { const k = e => e.key === 'Escape' && close(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); });
  useExitFade(ref);
  return createPortal(
    <div ref={ref} className="modal-scrim" onMouseDown={e => e.target === e.currentTarget && close()}>
      <div className={`modal ${className}`} style={{ width }} role="dialog" aria-label={title}>
        {title && <header className="modal-head"><h2>{title}</h2><IconButton icon={X} label="Close" onClick={close} /></header>}
        {typeof children === 'function' ? children(close) : children}
      </div>
    </div>, document.body);
}

// Our own confirm dialog (the browser's native one is never used).
let askFn = null;
export function confirmDialog(opts) { return new Promise(resolve => askFn?.({ ...opts, resolve })); }
export function ConfirmHost() {
  const [ask, setAsk] = useState(null);
  useEffect(() => { askFn = setAsk; return () => { askFn = null; }; }, []);
  if (!ask) return null;
  const done = v => { ask.resolve(v); setAsk(null); };
  return (
    <Modal title={ask.title} onClose={() => done(false)} width={400}>
      {close => <>
        {ask.text && <p className="modal-text">{ask.text}</p>}
        <footer className="modal-foot">
          <button className="btn ghost" onClick={() => { close(); setTimeout(() => done(false), 0); }}>Cancel</button>
          <button className={`btn ${ask.danger ? 'danger' : 'primary'}`} onClick={() => { ask.resolve(true); close(); }} autoFocus>{ask.ok || 'OK'}</button>
        </footer>
      </>}
    </Modal>
  );
}

// Context menu, opened at the pointer or under an element.
let menuFn = null;
export function openMenu(e, items) {
  e.preventDefault(); e.stopPropagation();
  const r = e.currentTarget?.getBoundingClientRect?.();
  const at = e.type === 'contextmenu' || !r ? { x: e.clientX, y: e.clientY } : { x: r.left, y: r.bottom + 6 };
  menuFn?.({ ...at, doc: e.currentTarget?.ownerDocument || e.target?.ownerDocument || document, items: items.filter(Boolean) });
}
export function MenuHost() {
  const [menu, setMenu] = useState(null);
  const ref = useRef();
  const [pos, setPos] = useState(null);
  useEffect(() => { menuFn = m => { setPos(null); setMenu(m); }; return () => { menuFn = null; }; }, []);
  useLayoutEffect(() => {
    if (!menu || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    const { innerWidth: w, innerHeight: h } = menu.doc.defaultView;
    setPos({ x: Math.max(8, Math.min(menu.x, w - r.width - 8)), y: menu.y + r.height > h - 8 ? Math.max(8, Math.min(menu.y - r.height, h - r.height - 8)) : menu.y });
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    const off = () => setMenu(null);
    const key = e => e.key === 'Escape' && off();
    const view = menu.doc.defaultView;   // the menu may be in the call's pop-out window
    if (!view) return off();
    setTimeout(() => view.addEventListener('mousedown', off), 0);
    view.addEventListener('keydown', key); view.addEventListener('blur', off);
    return () => { view.removeEventListener('mousedown', off); view.removeEventListener('keydown', key); view.removeEventListener('blur', off); };
  }, [menu]);
  if (!menu) return null;
  return createPortal(
    <div ref={ref} className="menu" style={{ left: pos?.x ?? menu.x, top: pos?.y ?? menu.y, visibility: pos ? 'visible' : 'hidden' }} onMouseDown={e => e.stopPropagation()}>
      {menu.items.map((it, i) => it === '-' ? <hr key={i} /> : (
        <button key={i} role="menuitem" className={`menu-item ${it.danger ? 'is-danger' : ''}`} disabled={it.disabled} onClick={() => { setMenu(null); it.onClick?.(); }}>
          {it.icon && <it.icon size={16} strokeWidth={1.75} />}<span>{it.label}</span>{it.hint && <kbd>{it.hint}</kbd>}
        </button>
      ))}
    </div>, menu.doc.body);
}

export function Toasts() {
  const toasts = useStore(s => s.toasts);
  return <div className="toasts" aria-live="polite">{toasts.map(t => <div key={t.id} className={`toast is-${t.kind}`}>{t.text}</div>)}</div>;
}

export function Empty({ title, children, art }) {
  return <div className="empty">{art}<h3>{title}</h3>{children && <p>{children}</p>}</div>;
}

export const me = () => getState().me;

// The wordmark: the o of Wolf is the ember ring a speaking voice gets in a call.
export function Wordmark({ big, pulse }) {
  return <span className={`wordmark ${big ? 'is-big' : ''} ${pulse ? 'is-pulse' : ''}`} aria-label="Wolf" role="img"><span aria-hidden>W</span><i aria-hidden /><span aria-hidden>lf</span></span>;
}
