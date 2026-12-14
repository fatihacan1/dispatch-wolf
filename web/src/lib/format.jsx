// Message text: **bold**, *italic*, ~~strike~~, `code`, ```blocks```, links and > quotes. No HTML is ever injected.
import React from 'react';

const INLINE = /(\*\*[^*\n]+\*\*|~~[^~\n]+~~|`[^`\n]+`|\*[^*\s][^*\n]*\*|_[^_\s][^_\n]*_|https?:\/\/[^\s<]+[^\s<.,:;"')\]!?])/g;

function inline(text, key = 0) {
  const re = new RegExp(INLINE.source, 'g'); const out = []; let last = 0; let m; let i = 0;

  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0]; const k = `${key}-${i++}`;
    if (t.startsWith('**')) out.push(<strong key={k}>{inline(t.slice(2, -2), k)}</strong>);
    else if (t.startsWith('~~')) out.push(<s key={k}>{inline(t.slice(2, -2), k)}</s>);
    else if (t.startsWith('`')) out.push(<code key={k}>{t.slice(1, -1)}</code>);
    else if (t.startsWith('*') || t.startsWith('_')) out.push(<em key={k}>{inline(t.slice(1, -1), k)}</em>);
    else out.push(<a key={k} href={t} target="_blank" rel="noreferrer noopener">{t}</a>);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function renderBody(body) {
  if (!body) return null;
  const parts = body.split(/```(?:[a-z0-9+-]*\n)?([\s\S]*?)```/g);
  const out = [];
  parts.forEach((part, i) => {
    if (i % 2 === 1) { out.push(<pre key={i}><code>{part.replace(/\n$/, '')}</code></pre>); return; }
    let text = part;
    if (i > 0) text = text.replace(/^\n/, '');
    if (i < parts.length - 1) text = text.replace(/\n$/, '');
    const lines = text.split('\n');
    if (lines.length === 1 && lines[0] === '' ) return;
    let quote = []; let fresh = true;
    const flush = k => { if (quote.length) { out.push(<blockquote key={k}>{quote.map((q, j) => <React.Fragment key={j}>{j > 0 && <br />}{inline(q, `${k}q${j}`)}</React.Fragment>)}</blockquote>); quote = []; fresh = true; } };
    lines.forEach((line, j) => {
      const k = `${i}-${j}`;
      if (/^>\s?/.test(line)) { quote.push(line.replace(/^>\s?/, '')); return; }
      flush(k + 'b');
      if (!fresh) out.push(<br key={k + 'br'} />);
      out.push(<React.Fragment key={k}>{inline(line, k)}</React.Fragment>);
      fresh = false;
    });
    flush(`${i}-end`);
  });
  // Drop a leading <br> left by the split.
  while (out[0]?.type === 'br') out.shift();
  return out;
}

export const onlyEmoji = body => !!body && body.length <= 24 && /^(\p{Extended_Pictographic}|\p{Emoji_Component}|‍|️|\s)+$/u.test(body) && !/^[\d#*\s]+$/.test(body);

export function bytes(n) { if (n < 1024) return `${n} B`; if (n < 1048576) return `${(n / 1024).toFixed(0)} KB`; if (n < 1073741824) return `${(n / 1048576).toFixed(1)} MB`; return `${(n / 1073741824).toFixed(2)} GB`; }
export function clock(ts) { return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
export function dayLabel(ts) {
  const d = new Date(ts); const today = new Date(); const y = new Date(); y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { day: 'numeric', month: 'long', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}
export function when(ts) {
  const d = new Date(ts); const today = new Date();
  if (d.toDateString() === today.toDateString()) return clock(ts);
  return `${dayLabel(ts)} ${clock(ts)}`;
}
export function ago(ts) {
  if (!ts) return 'never';
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'just now'; if (s < 3600) return `${Math.floor(s / 60)} min ago`; if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
export function duration(since) { const s = Math.max(0, Math.floor((Date.now() - since) / 1000)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60; return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + `:${String(x).padStart(2, '0')}`; }

// Plain text for one-line previews (reply bars, chat list).
export const plain = body => (body || '').replace(/```[\s\S]*?```/g, '[code]').replace(/[*_~`>]/g, '').replace(/\s+/g, ' ').trim();
