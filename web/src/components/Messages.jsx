import React, { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { SmilePlus, Reply, Pencil, Trash2, Copy, Download, FileText, CornerUpLeft, MoreHorizontal } from 'lucide-react';
import { useStore, loadPage, userById, getState, fail, setState } from '../lib/store.js';
import { api, post, fileUrl } from '../lib/api.js';
import { renderBody, onlyEmoji, clock, dayLabel, when, bytes, plain } from '../lib/format.jsx';
import { Avatar, IconButton, openMenu, confirmDialog } from './ui.jsx';
import { EmojiPicker, QUICK } from './EmojiPicker.jsx';

const GROUP_GAP = 7 * 60 * 1000;

export function Messages({ conv, channel, intro, onReply, editing, setEditing }) {
  const page = useStore(s => s.pages[channel]);
  const me = useStore(s => s.me.id);
  const scroller = useRef();
  const atBottom = useRef(true);
  const prevHeight = useRef(0);
  const prevFirst = useRef(null);
  const messages = page?.messages || [];

  // Stay pinned to the bottom when new messages arrive; keep position when older ones load above.
  useLayoutEffect(() => {
    const el = scroller.current; if (!el) return;
    const first = messages[0]?.id;
    if (prevFirst.current && first !== prevFirst.current && prevHeight.current) el.scrollTop += el.scrollHeight - prevHeight.current;
    else if (atBottom.current) el.scrollTop = el.scrollHeight;
    prevFirst.current = first; prevHeight.current = el.scrollHeight;
  }, [messages]);
  useLayoutEffect(() => { atBottom.current = true; prevFirst.current = null; const el = scroller.current; if (el) el.scrollTop = el.scrollHeight; }, [channel]);
  // Images growing after load should not push the view up.
  useEffect(() => {
    const el = scroller.current; if (!el) return;
    const ro = new ResizeObserver(() => { if (atBottom.current) el.scrollTop = el.scrollHeight; prevHeight.current = el.scrollHeight; });
    ro.observe(el); for (const c of el.children) ro.observe(c);
    return () => ro.disconnect();
  }, [messages.length, channel]);

  const onScroll = () => {
    const el = scroller.current;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    if (el.scrollTop < 200 && page?.more && !page.loading) { prevHeight.current = el.scrollHeight; loadPage(channel, true); }
  };

  const rows = [];
  let prev = null;
  for (const m of messages) {
    if (!prev || new Date(prev.ts).toDateString() !== new Date(m.ts).toDateString()) rows.push(<div key={'d' + m.ts} className="day"><span>{dayLabel(m.ts)}</span></div>);
    const head = !prev || prev.author !== m.author || m.ts - prev.ts > GROUP_GAP || m.reply || prev.deleted !== m.deleted || new Date(prev.ts).toDateString() !== new Date(m.ts).toDateString();
    rows.push(<Message key={m.id} m={m} head={head} mine={m.author === me} reply={m.reply ? page.replies?.[m.reply] || messages.find(x => x.id === m.reply) : null}
      onReply={onReply} editing={editing === m.id} setEditing={setEditing} />);
    prev = m;
  }
  return (
    <div className="messages" ref={scroller} onScroll={onScroll}>
      <div className="messages-inner">
        {(!page?.more && page?.loaded) && intro}
        {page?.loading && !messages.length && <div className="loading-lines"><i /><i /><i /></div>}
        {rows}
      </div>
    </div>
  );
}

const Message = memo(function Message({ m, head, mine, reply, onReply, editing, setEditing }) {
  const author = useStore(() => userById(m.author));
  const [picker, setPicker] = useState(null);
  const react = (emoji, on) => post('/api/react', { msg: m.id, emoji, on }).catch(fail);
  const toggle = emoji => react(emoji, !(m.reactions[emoji] || []).includes(getState().me.id));
  const remove = async () => { if (await confirmDialog({ title: 'Delete message?', text: 'It disappears for everyone in this chat.', ok: 'Delete', danger: true })) api(`/api/messages/${m.id}`, { method: 'DELETE' }).catch(fail); };
  const menu = e => openMenu(e, [
    { label: 'Add reaction', icon: SmilePlus, onClick: () => setPicker(e.currentTarget?.getBoundingClientRect?.() || { top: e.clientY, bottom: e.clientY, right: e.clientX }) },
    { label: 'Reply', icon: Reply, onClick: () => onReply(m) },
    mine && !m.deleted && { label: 'Edit', icon: Pencil, onClick: () => setEditing(m.id) },
    m.body && { label: 'Copy text', icon: Copy, onClick: () => navigator.clipboard.writeText(m.body) },
    mine && !m.deleted && '-',
    mine && !m.deleted && { label: 'Delete', icon: Trash2, danger: true, onClick: remove },
  ]);
  if (m.deleted) return <div className={`msg is-deleted ${head ? 'has-head' : ''}`}><div className="msg-gutter">{head && <Avatar id={m.author} size={38} />}</div><div className="msg-main">{head && <MsgHead author={author} ts={m.ts} />}<p className="msg-gone">Message deleted</p></div></div>;
  const big = onlyEmoji(m.body) && !m.files.length;
  return (
    <div className={`msg ${head ? 'has-head' : ''} ${editing ? 'is-editing' : ''} ${picker ? 'is-hovered' : ''}`} onContextMenu={menu} data-id={m.id}>
      {reply && <ReplyLine reply={reply} />}
      <div className="msg-gutter">{head ? <Avatar id={m.author} size={38} /> : <time className="msg-time-side">{clock(m.ts)}</time>}</div>
      <div className="msg-main">
        {head && <MsgHead author={author} ts={m.ts} />}
        {editing ? <EditBox m={m} done={() => setEditing(null)} /> : m.body && <div className={`msg-body ${big ? 'is-big' : ''}`}>{renderBody(m.body)}{m.edited > 0 && <span className="edited" title={when(m.edited)}> (edited)</span>}</div>}
        {m.files.length > 0 && <div className="attachments">{m.files.map(f => <Attachment key={f.hash} f={f} />)}</div>}
        {Object.keys(m.reactions).length > 0 && <Reactions m={m} toggle={toggle} addMore={r => setPicker(r)} />}
      </div>
      {!editing && <div className="msg-tools" role="toolbar">
        {QUICK.slice(0, 3).map(e => <button key={e} className="quick" onClick={() => toggle(e)} aria-label={`React ${e}`}>{e}</button>)}
        <IconButton icon={SmilePlus} size={17} label="Add reaction" onClick={e => setPicker(e.currentTarget.getBoundingClientRect())} />
        <IconButton icon={Reply} size={17} label="Reply" onClick={() => onReply(m)} />
        {mine && <IconButton icon={Pencil} size={17} label="Edit" onClick={() => setEditing(m.id)} />}
        <IconButton icon={MoreHorizontal} size={17} label="More" onClick={menu} />
      </div>}
      {picker && <EmojiPicker anchor={picker} onPick={e => react(e, true)} onClose={() => setPicker(null)} />}
    </div>
  );
});

function MsgHead({ author, ts }) {
  return <div className="msg-head"><span className="msg-author">{author.name}</span><time title={new Date(ts).toLocaleString()}>{when(ts)}</time></div>;
}

function ReplyLine({ reply }) {
  const u = useStore(() => userById(reply.author));
  const jump = () => { const el = document.querySelector(`[data-id="${reply.id}"]`); if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.classList.add('is-flash'); setTimeout(() => el.classList.remove('is-flash'), 1400); } };
  return (
    <button className="reply-line" onClick={jump}>
      <CornerUpLeft size={14} strokeWidth={1.75} /><Avatar id={reply.author} size={16} /><b>{u.name}</b>
      <span>{reply.deleted ? 'Message deleted' : plain(reply.body) || (reply.files.length ? 'Attachment' : '')}</span>
    </button>
  );
}

function Reactions({ m, toggle, addMore }) {
  const me = useStore(s => s.me.id);
  const names = ids => ids.map(id => id === me ? 'You' : userById(id).name).join(', ');
  return (
    <div className="reactions">
      {Object.entries(m.reactions).map(([emoji, users]) => (
        <button key={emoji} className={`reaction ${users.includes(me) ? 'is-mine' : ''}`} onClick={() => toggle(emoji)} data-tip={`${names(users)} reacted ${emoji}`}>
          <span className="reaction-emoji">{emoji}</span><span className="reaction-n">{users.length}</span>
        </button>
      ))}
      <button className="reaction add" onClick={e => addMore(e.currentTarget.getBoundingClientRect())} aria-label="Add reaction"><SmilePlus size={15} strokeWidth={1.75} /></button>
    </div>
  );
}

function Attachment({ f }) {
  const [state, setStateL] = useState('loading');
  const src = fileUrl(f.hash);
  const box = f.w && f.h ? fit(f.w, f.h) : null;
  if (f.mime.startsWith('image/')) {
    return (
      <button className={`att-image is-${state}`} style={box ? { width: box.w, aspectRatio: `${f.w} / ${f.h}` } : undefined} onClick={() => setState({ lightbox: f })} aria-label={`Open ${f.name}`}>
        <img src={src} alt={f.name} width={box?.w} height={box?.h} loading="lazy" onLoad={() => setStateL('ready')} onError={() => setStateL('missing')} />
        {state === 'missing' && <span className="att-missing">Waiting for someone who has this picture to come online</span>}
      </button>
    );
  }
  if (f.mime.startsWith('video/')) return <video className="att-video" src={src} controls preload="metadata" style={box ? { width: box.w, aspectRatio: `${f.w} / ${f.h}` } : undefined} />;
  if (f.mime.startsWith('audio/')) return <div className="att-file"><FileText size={22} strokeWidth={1.5} /><div className="att-meta"><b>{f.name}</b><audio src={src} controls preload="none" /></div></div>;
  return (
    <div className="att-file">
      <FileText size={22} strokeWidth={1.5} />
      <div className="att-meta"><b>{f.name}</b><span>{bytes(f.size)}</span></div>
      <a className="icon-btn" href={fileUrl(f.hash, true)} download={f.name} aria-label={`Download ${f.name}`} data-tip="Download"><Download size={18} strokeWidth={1.75} /></a>
    </div>
  );
}
const fit = (w, h) => { const s = Math.min(1, 420 / w, 320 / h); return { w: Math.round(w * s), h: Math.round(h * s) }; };

function EditBox({ m, done }) {
  const [text, setText] = useState(m.body);
  const ref = useRef();
  useEffect(() => { const el = ref.current; el.focus(); el.setSelectionRange(el.value.length, el.value.length); grow(el); }, []);
  const save = () => { if (text.trim() && text !== m.body) api(`/api/messages/${m.id}`, { method: 'PATCH', body: { body: text } }).catch(fail); done(); };
  return (
    <div className="edit-box">
      <textarea ref={ref} value={text} onChange={e => { setText(e.target.value); grow(e.target); }}
        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); save(); } if (e.key === 'Escape') { e.stopPropagation(); done(); } }} />
      <p>Escape to <button onClick={done}>cancel</button> · Enter to <button onClick={save}>save</button></p>
    </div>
  );
}
export const grow = el => { el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 280) + 'px'; };
