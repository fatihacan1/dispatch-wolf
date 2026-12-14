import React, { useEffect, useRef, useState } from 'react';
import { Hash, Plus, Phone, Video, UserPlus, Users, PanelRight, Pencil, Trash2, LogOut, MoreHorizontal, Crown, UserMinus, MessageCircle, PictureInPicture2 } from 'lucide-react';
import { useStore, convTitle, userById, loadPage, openConv, getState, fail, refresh, openDm, markRead } from '../lib/store.js';
import { api, post } from '../lib/api.js';
import { Avatar, GroupAvatar, IconButton, openMenu, confirmDialog, Modal } from './ui.jsx';
import { Messages } from './Messages.jsx';
import { Composer } from './Composer.jsx';
import { CallStage } from './CallStage.jsx';
import { popOut } from './Popout.jsx';
import { join, toggleCamera, inCall, leaveElsewhere, PAGE } from '../lib/rtc.js';
import { ago } from '../lib/format.jsx';
import { statusLabel } from './Sidebar.jsx';
import { PeoplePicker } from './Dialogs.jsx';

export function Chat({ convId, channelId }) {
  const conv = useStore(s => s.convs.find(c => c.id === convId));
  const title = useStore(() => convTitle(conv));
  const [reply, setReply] = useState(null);
  const [editing, setEditing] = useState(null);
  const [panel, setPanel] = useState(() => localStorage.getItem('wolf.panel') !== '0');
  const [drop, setDrop] = useState(false);
  const [adding, setAdding] = useState(false);
  const filesRef = useRef();
  useEffect(() => { setReply(null); setEditing(null); }, [channelId]);
  useEffect(() => { loadPage(channelId); }, [channelId]);
  useEffect(() => { const f = () => document.visibilityState === 'visible' && markRead(channelId); window.addEventListener('focus', f); return () => window.removeEventListener('focus', f); }, [channelId]);
  if (!conv) return null;
  const channel = conv.channels.find(c => c.id === channelId) || conv.channels[0];
  const other = conv.kind === 'dm' ? conv.other : null;
  const togglePanel = () => { setPanel(p => { localStorage.setItem('wolf.panel', p ? '0' : '1'); return !p; }); };
  const startCall = video => callConv(conv.id, video);
  const editLast = () => { const mine = getState().pages[channelId]?.messages.filter(m => m.author === getState().me.id && !m.deleted).at(-1); if (mine) setEditing(mine.id); };

  return (
    <section className="room" onDragEnter={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDrop(true); } }}>
      <header className="chat-head">
        <div className="chat-title">
          {conv.kind === 'dm' ? <Avatar id={other} size={30} status /> : <GroupAvatar conv={conv} size={30} />}
          <TitleText conv={conv} title={title} />
        </div>
        <nav className="channels" aria-label="Text channels">
          {conv.channels.map(ch => <ChannelTab key={ch.id} conv={conv} ch={ch} current={ch.id === channel.id} />)}
          <button className="channel-add" onClick={() => addChannel(conv)} aria-label="New text channel" data-tip="New text channel"><Plus size={15} strokeWidth={2} /></button>
        </nav>
        <div className="chat-actions">
          {!inCall(conv.id) && <IconButton icon={Phone} label="Start a voice call" onClick={() => startCall(false)} />}
          {!inCall(conv.id) && <IconButton icon={Video} label="Start a video call" onClick={() => startCall(true)} />}
          {conv.kind === 'group' && <IconButton icon={UserPlus} label="Add people" onClick={() => setAdding(true)} />}
          <IconButton icon={PictureInPicture2} label="Pop out into its own window" onClick={() => popOut(null, null, conv.id)} />
          <IconButton icon={conv.kind === 'group' ? Users : PanelRight} label={panel ? 'Hide side panel' : 'Show side panel'} active={panel} onClick={togglePanel} />
          {conv.kind === 'group' && <IconButton icon={MoreHorizontal} label="Group options" onClick={e => groupMenu(e, conv)} />}
        </div>
      </header>
      <div className="chat-body">
        <div className="chat-col">
          <CallArea conv={conv} />
          <Messages conv={conv.id} channel={channel.id} onReply={setReply} editing={editing} setEditing={setEditing}
            intro={<Intro conv={conv} channel={channel} title={title} />} />
          <Composer conv={conv.id} channel={channel.id} reply={reply} clearReply={() => setReply(null)} onEditLast={editLast} filesRef={filesRef}
            placeholder={channel.id === conv.id ? (conv.kind === 'dm' ? `Message ${title}` : `Message ${title}`) : `Message #${channel.name}`} />
        </div>
        <aside className={`side-panel ${panel ? 'is-open' : ''}`} aria-hidden={!panel}>
          {conv.kind === 'dm' ? <Profile id={other} conv={conv.id} /> : <Members conv={conv} onAdd={() => setAdding(true)} />}
        </aside>
      </div>
      {drop && <div className="drop-zone" onDragOver={e => e.preventDefault()} onDragLeave={e => { if (e.currentTarget === e.target) setDrop(false); }}
        onDrop={e => { e.preventDefault(); setDrop(false); const fs = [...e.dataTransfer.files]; if (fs.length) filesRef.current?.(fs); }}>
        <div className="drop-card"><span className="display">Drop to send</span><p>to {channel.id === conv.id ? title : '#' + channel.name}</p></div>
      </div>}
      {adding && <PeoplePicker title="Add people" exclude={conv.members} confirm="Add" onClose={() => setAdding(false)}
        onDone={async ids => { try { await post(`/api/groups/${conv.id}/add`, { users: ids }); await refresh(); } catch (e) { fail(e); } }} />}
    </section>
  );
}

function TitleText({ conv, title }) {
  const [edit, setEdit] = useState(false);
  const [val, setVal] = useState(conv.name);
  const other = useStore(() => conv.kind === 'dm' ? userById(conv.other) : null);
  if (edit) {
    const save = () => { setEdit(false); if (val.trim() !== conv.name) post(`/api/groups/${conv.id}/rename`, { name: val.trim() }).then(refresh, fail); };
    return <input className="title-edit" autoFocus value={val} maxLength={64} onChange={e => setVal(e.target.value)} onBlur={save} onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEdit(false); }} />;
  }
  return (
    <div className="title-text">
      <h1 className="display" onDoubleClick={() => conv.kind === 'group' && (setVal(conv.name), setEdit(true))}>{title}</h1>
      {other && <span className="title-sub">{other.online ? statusLabel(other.status) : `Offline · last here ${ago(other.seen)}`}</span>}
      {conv.kind === 'group' && <span className="title-sub">{conv.members.length} members</span>}
    </div>
  );
}

function ChannelTab({ conv, ch, current }) {
  const [edit, setEdit] = useState(false);
  const [val, setVal] = useState(ch.name);
  const general = ch.id === conv.id;
  const menu = e => !general && openMenu(e, [
    { label: 'Rename channel', icon: Pencil, onClick: () => { setVal(ch.name); setEdit(true); } },
    { label: 'Delete channel', icon: Trash2, danger: true, onClick: async () => { if (await confirmDialog({ title: `Delete #${ch.name}?`, text: 'The channel and its messages go away for everyone in this chat.', ok: 'Delete', danger: true })) api(`/api/channels/${ch.id}`, { method: 'DELETE' }).then(() => { refresh(); if (current) openConv(conv.id, conv.id); }, fail); } },
  ]);
  if (edit) {
    const save = () => { setEdit(false); if (val.trim() && val !== ch.name) api(`/api/channels/${ch.id}`, { method: 'PATCH', body: { name: val } }).then(refresh, fail); };
    return <input className="channel-edit" autoFocus value={val} maxLength={40} onChange={e => setVal(e.target.value)} onBlur={save} onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEdit(false); }} />;
  }
  return (
    <button className={`channel ${current ? 'is-current' : ''} ${ch.unread ? 'is-unread' : ''}`} onClick={() => openConv(conv.id, ch.id)} onContextMenu={menu} onDoubleClick={() => !general && (setVal(ch.name), setEdit(true))}>
      <Hash size={14} strokeWidth={2} /><span>{ch.name}</span>{ch.unread > 0 && !current && <b className="count">{ch.unread}</b>}
    </button>
  );
}

async function addChannel(conv) {
  const name = await askName();
  if (!name) return;
  try { const { id } = await post('/api/channels', { conv: conv.id, name }); await refresh(); openConv(conv.id, id); } catch (e) { fail(e); }
}
let askNameFn;
export function askName() { return new Promise(r => askNameFn?.(r)); }
export function ChannelNameHost() {
  const [res, setRes] = useState(null);
  const [val, setVal] = useState('');
  useEffect(() => { askNameFn = r => { setVal(''); setRes(() => r); }; }, []);
  if (!res) return null;
  const done = v => { res(v); setRes(null); };
  return (
    <Modal title="New text channel" onClose={() => done(null)} width={400}>
      {close => <form onSubmit={e => { e.preventDefault(); if (val.trim()) { res(val.trim()); close(); } }}>
        <p className="modal-text">A second place to talk in this chat, for one topic: clips, plans, links.</p>
        <label className="field"><span>Name</span><div className="prefixed"><Hash size={16} /><input autoFocus value={val} maxLength={40} onChange={e => setVal(e.target.value)} placeholder="plans" /></div></label>
        <footer className="modal-foot"><button type="button" className="btn ghost" onClick={close}>Cancel</button><button className="btn primary" disabled={!val.trim()}>Create</button></footer>
      </form>}
    </Modal>
  );
}

function groupMenu(e, conv) {
  const me = getState().me.id;
  openMenu(e, [
    { label: 'Rename group', icon: Pencil, onClick: () => document.querySelector('.title-text h1')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })) },
    { label: 'New text channel', icon: Hash, onClick: () => addChannel(conv) },
    '-',
    { label: 'Leave group', icon: LogOut, danger: true, onClick: async () => { if (await confirmDialog({ title: `Leave ${convTitle(conv)}?`, text: conv.owner === me ? 'You made this group. It keeps going without you.' : 'You can come back if someone adds you again.', ok: 'Leave', danger: true })) post(`/api/groups/${conv.id}/leave`).then(refresh, fail); } },
  ]);
}

// I am in this call from another Wolf page (another Dispatch tab): say so instead of offering to join.
function CallArea({ conv }) {
  const elsewhere = useStore(s => !!s.voice[conv.id]?.[s.me.id] && s.call?.conv !== conv.id && !!s.callPage && s.callPage !== PAGE);
  if (!elsewhere) return <CallStage conv={conv} />;
  return (
    <div className="call-invite">
      <span><b>You are in this call</b> in another tab</span>
      <button className="btn ghost" onClick={leaveElsewhere}>Leave</button>
      <button className="btn primary" onClick={() => join(conv.id).catch(fail)}><Phone size={16} strokeWidth={2} />Move here</button>
    </div>
  );
}

export async function callConv(id, video) {
  try { openConv(id); await join(id); if (video) await toggleCamera(); } catch (e) { fail(e); }
}
function CallButtons({ conv }) {
  const live = useStore(s => s.call?.conv === conv);
  if (live) return null;
  return (
    <div className="call-buttons">
      <button className="btn ghost" onClick={() => callConv(conv)}><Phone size={16} />Call</button>
      <button className="btn ghost" onClick={() => callConv(conv, true)}><Video size={16} />Video</button>
    </div>
  );
}

function Intro({ conv, channel, title }) {
  const general = channel.id === conv.id;
  return (
    <div className="intro">
      {general && <img className="intro-art" src="/art/pair.webp" alt="" />}
      {conv.kind === 'dm' ? <Avatar id={conv.other} size={84} /> : <GroupAvatar conv={conv} size={84} />}
      <h2 className="display">{general ? title : `#${channel.name}`}</h2>
      <p>{general ? (conv.kind === 'dm' ? `This is the start of your chat with ${title}. It lives on your two computers and nowhere else.` : `The start of ${title}. Every member keeps a copy; anyone online passes messages on.`) : `The start of #${channel.name}.`}</p>
      {general && <CallButtons conv={conv.id} />}
    </div>
  );
}

function Profile({ id, conv }) {
  const u = useStore(() => userById(id));
  const groups = useStore(s => s.convs.filter(c => c.kind === 'group' && c.members.includes(id)));
  return (
    <div className="profile">
      <Avatar id={id} size={120} status />
      <h2 className="display">{u.name}</h2>
      <p className="profile-status">{u.online ? statusLabel(u.status) : `Offline · last here ${ago(u.seen)}`}</p>
      <CallButtons conv={conv} />
      {u.about && <p className="profile-about">{u.about}</p>}
      {groups.length > 0 && <div className="profile-groups"><h4>Groups together</h4>{groups.map(g => <button key={g.id} className="mini-row" onClick={() => openConv(g.id)}><GroupAvatar conv={g} size={24} /><span>{convTitle(g)}</span></button>)}</div>}
    </div>
  );
}

function Members({ conv, onAdd }) {
  const me = useStore(s => s.me.id);
  const voice = useStore(s => s.voice[conv.id] || {});
  const users = useStore(() => conv.members.map(userById));
  const online = users.filter(u => u.id === me || u.online), offline = users.filter(u => u.id !== me && !u.online);
  const row = u => (
    <div key={u.id} className={`member ${u.id !== me && !u.online ? 'is-off' : ''}`} onContextMenu={e => memberMenu(e, conv, u)} onClick={e => u.id !== me && memberMenu(e, conv, u)}>
      <Avatar id={u.id} size={32} status={u.id === me ? 'online' : true} />
      <span className="member-name">{u.name}{u.id === me && <em> (you)</em>}</span>
      {conv.owner === u.id && <Crown size={14} className="crown" aria-label="Made the group" />}
      {voice[u.id] && <Phone size={13} className="in-call" aria-label="In the call" />}
    </div>
  );
  return (
    <div className="members">
      <h4>Online — {online.length}</h4>{online.map(row)}
      {offline.length > 0 && <><h4>Offline — {offline.length}</h4>{offline.map(row)}</>}
      <button className="btn ghost wide" onClick={onAdd}><UserPlus size={16} strokeWidth={1.75} />Add people</button>
    </div>
  );
}
function memberMenu(e, conv, u) {
  const me = getState().me.id;
  if (u.id === me) return;
  openMenu(e, [
    u.relation === 'friend' && { label: 'Message', icon: MessageCircle, onClick: () => openDm(u.id).catch(fail) },
    u.relation !== 'friend' && u.relation !== 'out' && { label: 'Add friend', icon: UserPlus, onClick: () => post('/api/friends', { code: u.id }).then(refresh, fail) },
    conv.owner === me && '-',
    conv.owner === me && { label: `Remove ${u.name}`, icon: UserMinus, danger: true, onClick: async () => { if (await confirmDialog({ title: `Remove ${u.name}?`, text: 'They stop getting new messages from this group.', ok: 'Remove', danger: true })) post(`/api/groups/${conv.id}/kick`, { user: u.id }).then(refresh, fail); } },
  ]);
}
