import { Wordmark } from './ui.jsx';
import React, { useMemo, useState } from 'react';
import { Users, Plus, Mic, MicOff, Headphones, HeadphoneOff, Settings, PhoneOff, Search, Signal, MonitorUp, Video, Phone, Check, PictureInPicture2 } from 'lucide-react';
import { callConv } from './Chat.jsx';
import { useStore, openHome, openConv, convTitle, userById, getState, setState, markRead } from '../lib/store.js';
import { Avatar, GroupAvatar, IconButton, openMenu } from './ui.jsx';
import { leave, toggleMute, toggleDeaf, pttName } from '../lib/rtc.js';
import { useTick } from './hooks.js';
import { popOut } from './Popout.jsx';
import { duration, plain } from '../lib/format.jsx';

export function Sidebar({ onNewGroup, onSettings }) {
  const convs = useStore(s => s.convs);
  const view = useStore(s => s.view);
  const voice = useStore(s => s.voice);
  const pending = useStore(s => s.users.filter(u => u.relation === 'in').length);
  const [q, setQ] = useState('');
  // Only real chats: a DM shows once something was said in it, or while it is open or has a call.
  const list = useMemo(() => convs.filter(c => c.kind === 'group' || c.last || view.conv === c.id || voice[c.id])
    .filter(c => !q || convTitle(c).toLowerCase().includes(q.toLowerCase())), [convs, view.conv, voice, q]);

  return (
    <aside className="sidebar">
      <div className="side-top">
        <div className="brand"><Wordmark /><button className="brand-pop" onClick={popWolf} aria-label="Pop out into its own window" data-tip="Pop out"><PictureInPicture2 size={16} strokeWidth={1.75} /><span>Pop out</span></button></div>
        <label className="side-search">
          <Search size={15} strokeWidth={1.75} />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Find a chat" aria-label="Find a chat" />
        </label>
      </div>
      <nav className="side-scroll">
        <button className={`side-row nav ${view.kind === 'home' ? 'is-current' : ''}`} onClick={() => openHome()}>
          <Users size={18} strokeWidth={1.75} /><span>Friends</span>{pending > 0 && <b className="count">{pending}</b>}
        </button>
        <div className="side-head"><span>Chats</span><IconButton icon={Plus} size={16} label="New group" onClick={onNewGroup} /></div>
        {list.map(c => <ChatRow key={c.id} conv={c} current={view.conv === c.id} />)}
        {!list.length && !q && <img className="side-art" src="/art/howl.webp" alt="" />}
        {!list.length && <p className="side-empty">{q ? 'No chat with that name.' : 'Chats you start show up here.'}</p>}
      </nav>
      <CallPanel />
      <MeCard onSettings={onSettings} />
    </aside>
  );
}

function chatMenu(e, conv, unread) {
  const live = getState().call?.conv === conv.id;
  openMenu(e, [
    live ? { label: 'Leave call', icon: PhoneOff, danger: true, onClick: () => leave() } : { label: 'Call', icon: Phone, onClick: () => callConv(conv.id) },
    !live && { label: 'Video call', icon: Video, onClick: () => callConv(conv.id, true) },
    '-',
    { label: 'Mark as read', icon: Check, disabled: !unread, onClick: () => conv.channels.forEach(c => markRead(c.id)) },
  ].filter(Boolean));
}

function ChatRow({ conv, current }) {
  const me = useStore(s => s.me.id);
  const title = useStore(() => convTitle(conv));
  const other = useStore(() => conv.kind === 'dm' ? userById(conv.other) : null);
  const callers = useStore(s => Object.keys(s.voice[conv.id] || {}));
  const unread = conv.channels.reduce((n, c) => n + c.unread, 0);
  const lastAuthor = useStore(() => conv.last && conv.kind === 'group' ? (conv.last.author === me ? 'You' : userById(conv.last.author).name) : null);
  const line = conv.last ? (plain(conv.last.body) || (conv.last.files ? `Sent ${conv.last.files > 1 ? conv.last.files + ' files' : 'a file'}` : '')) : conv.kind === 'group' ? `${conv.members.length} members` : 'Say hi';
  return (
    <button className={`side-row chat ${current ? 'is-current' : ''} ${unread ? 'is-unread' : ''}`} onClick={() => openConv(conv.id)} onContextMenu={e => chatMenu(e, conv, unread)}>
      {conv.kind === 'dm' ? <Avatar id={conv.other} size={34} status /> : <GroupAvatar conv={conv} size={34} />}
      <span className="chat-text">
        <span className="chat-name">{title}</span>
        <span className="chat-line">{callers.length ? <><span className="live-word">In a call</span> · {callers.length}</> : <>{lastAuthor && `${lastAuthor}: `}{line}</>}</span>
      </span>
      {unread > 0 && <b className="count">{unread > 99 ? '99+' : unread}</b>}
      {other && !other.online && !unread && null}
    </button>
  );
}

// How the call is doing, from the connection states of the others ("connected,failed").
export function callStatus(states) {
  const list = states ? states.split(',') : [];
  const quality = !list.length ? 'waiting' : list.every(s => s === 'connected') ? 'good' : list.some(s => s === 'failed') ? 'bad' : 'connecting';
  return [quality, { waiting: 'Waiting for others', good: 'Voice connected', connecting: 'Connecting…', bad: 'Connection trouble' }[quality]];
}
function CallPanel() {
  const call = useStore(s => s.call);
  const title = useStore(s => s.call ? convTitle(s.convs.find(c => c.id === s.call.conv)) : '');
  const states = useStore(s => s.call ? Object.values(s.call.peers).map(p => p.state).join(',') : '');
  const pttKey = useStore(s => pttName(s.settings?.pttKey));
  useTick(call ? 1000 : 0);
  if (!call) return null;
  const [quality, label] = callStatus(states);
  return (
    <div className="call-panel">
      <button className="call-panel-info" onClick={() => openConv(call.conv)}>
        <span className={`call-state is-${quality}`}><Signal size={14} strokeWidth={2} />{label}</span>
        <span className="call-title">{title} · {duration(call.since)}</span>
        {call.ptt && call.mic && <span className={`call-ptt ${call.talk ? 'is-talking' : ''}`}>{call.talk ? 'Talking' : `Hold ${pttKey} to talk`}</span>}
      </button>
      <div className="call-panel-actions">
        {call.screen && <MonitorUp size={15} className="call-flag" aria-label="Sharing screen" />}
        {call.cam && <Video size={15} className="call-flag" aria-label="Camera on" />}
        <IconButton icon={PhoneOff} label="Leave call" danger onClick={() => leave()} />
      </div>
    </div>
  );
}

function MeCard({ onSettings }) {
  const me = useStore(s => s.me);
  const call = useStore(s => s.call);
  const socket = useStore(s => s.socket);
  return (
    <div className="me-card">
      <button className="me-who" onClick={onSettings} aria-label="Your profile and settings">
        <Avatar id={me.id} size={34} status={socket === 'up' ? me.status === 'invisible' ? 'offline' : me.status : 'offline'} />
        <span className="me-text"><span className="me-name">{me.name}</span><span className="me-status">{socket === 'up' ? statusLabel(me.status) : 'Reconnecting…'}</span></span>
      </button>
      <IconButton icon={call && !call.mic ? MicOff : Mic} label={call ? (call.mic ? 'Mute' : 'Unmute') : 'Mute (in a call)'} active={call && !call.mic} disabled={!call} onClick={toggleMute} />
      <IconButton icon={call?.deaf ? HeadphoneOff : Headphones} label={call?.deaf ? 'Undeafen' : 'Deafen'} active={call?.deaf} disabled={!call} onClick={toggleDeaf} />
      <IconButton icon={Settings} label="Settings" onClick={onSettings} />
    </div>
  );
}
export const statusLabel = s => ({ online: 'Online', idle: 'Away', dnd: 'Do not disturb', invisible: 'Invisible' }[s] || 'Online');
export { getState };

// The pop-out button at the top: the open chat, or the call, or else all of Wolf in its own window.
function popWolf() {
  const s = getState();
  if (s.view.kind === 'chat') return popOut(null, null, s.view.conv);
  if (s.call) return popOut(null);
  // Dispatch keeps only its own pop-out window in the app (any web address goes to the browser),
  // so open that window and fill it with all of Wolf.
  const old = s.popout?.win; if (old && !old.closed) { old.close(); setState({ popout: null }); }
  const win = window.open('', 'dispatch-popout', `popup,width=1100,height=720,left=${screenX + 60},top=${screenY + 60}`);
  if (!win) return;
  win.document.open();
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Wolf</title><style>html,body{margin:0;height:100%;background:#0d0e10;overflow:hidden}iframe{border:0;width:100%;height:100%;display:block}</style></head><body><iframe src="${location.origin}/" allow="clipboard-read; clipboard-write; fullscreen; autoplay; microphone; camera; display-capture; picture-in-picture"></iframe></body></html>`);
  win.document.close();
}
