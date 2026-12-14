import React, { useState } from 'react';
import { MessageCircle, Phone, MoreHorizontal, PictureInPicture2, Check, X, Copy, UserPlus, UserMinus, Ban, Undo2 } from 'lucide-react';
import { useStore, setState, getState, openDm, fail, toast, refresh, convById, openConv } from '../lib/store.js';
import { post, api } from '../lib/api.js';
import { Avatar, IconButton, openMenu, confirmDialog, Empty } from './ui.jsx';
import { join } from '../lib/rtc.js';
import { popOut } from './Popout.jsx';
import { ago } from '../lib/format.jsx';
import { statusLabel } from './Sidebar.jsx';

const TABS = [['online', 'Online'], ['all', 'All'], ['pending', 'Pending'], ['blocked', 'Blocked']];

export function Home() {
  const tab = useStore(s => s.view.tab || 'online');
  const users = useStore(s => s.users);
  const voice = useStore(s => s.voice);
  const friends = users.filter(u => u.relation === 'friend');
  const lists = {
    online: friends.filter(u => u.online).sort(byName),
    all: [...friends].sort((a, b) => (b.online - a.online) || byName(a, b)),
    pending: users.filter(u => u.relation === 'in' || u.relation === 'out').sort((a, b) => (a.relation === 'in' ? -1 : 1)),
    blocked: users.filter(u => u.relation === 'blocked'),
  };
  const list = lists[tab] || [];
  const inCall = id => Object.entries(voice).find(([, m]) => m[id])?.[0];
  return (
    <section className="home">
      <header className="home-head">
        <h1 className="display">Friends</h1>
        <nav className="tabs" role="tablist">
          {TABS.map(([k, label]) => (
            <button key={k} role="tab" aria-selected={tab === k} className={`tab ${tab === k ? 'is-current' : ''}`} onClick={() => setState(s => ({ view: { ...s.view, tab: k } }))}>
              {label}{k === 'pending' && lists.pending.some(u => u.relation === 'in') && <b className="count">{lists.pending.filter(u => u.relation === 'in').length}</b>}
            </button>
          ))}
        </nav>
      </header>
      <div className="home-body">
        <div className="home-main">
          {tab === 'pending' || tab === 'blocked'
            ? (list.length ? <div className="people-list"><h2 className="list-label">{tab === 'pending' ? 'Pending' : 'Blocked'} <span>{list.length}</span></h2>{list.map(u => <PersonRow key={u.id} user={u} />)}</div> : <Empty art={<img className="empty-art" src={tab === 'pending' ? '/art/howl.webp' : '/art/asleep.webp'} alt="" />} title={tab === 'pending' ? 'No requests waiting' : 'Nobody blocked'}>{tab === 'pending' ? 'Requests you send or get show here until they are answered.' : 'People you block cannot reach you.'}</Empty>)
            : list.length
              ? <div className="friends">
                  <h2 className="list-label">{tab === 'online' ? 'Online' : 'All friends'} <span>{list.length}</span></h2>
                  {list.map(u => <FriendRow key={u.id} user={u} call={inCall(u.id)} />)}
                </div>
              : <Empty art={<img className="empty-art" src="/art/asleep.webp" alt="" />} title={tab === 'online' ? 'Nobody is on right now' : 'No friends yet'}>{tab === 'online' ? 'Friends show up here while their Wolf is running.' : 'Send your friend code to someone, or paste theirs on the right.'}</Empty>}
        </div>
        <AddFriend />
      </div>
    </section>
  );
}
const byName = (a, b) => a.name.localeCompare(b.name);

// One friend per row: face, name, what they are doing; message and call on the right.
function FriendRow({ user, call }) {
  const conv = useStore(() => call ? convById(call) : null);
  const withMe = useStore(s => !!call && s.call?.conv === call);
  // Like Discord: a call between two people is theirs. A friend's call shows only when it is with me or in a group I am in.
  const live = !!conv && (conv.kind === 'group' || conv.kind === 'dm');
  const status = !user.online ? `Last here ${ago(user.seen)}`
    : !live ? statusLabel(user.status)
    : conv.kind === 'group' ? `In a call · ${conv.name || 'group'}`
    : withMe ? 'In a call with you' : 'Calling you';
  return (
    <div className={`friend ${user.online ? '' : 'is-away'}`} onClick={() => openDm(user.id).catch(fail)} onContextMenu={e => personMenu(e, user)} role="button" aria-label={`Message ${user.name}`} tabIndex={0} onKeyDown={e => e.key === 'Enter' && openDm(user.id).catch(fail)}>
      <Avatar id={user.id} size={40} status />
      <div className="friend-text">
        <strong>{user.name}</strong>
        <span><em className={live ? 'is-live' : ''}>{status}</em>{user.about && <> · {user.about}</>}</span>
      </div>
      <div className="friend-actions" onClick={e => e.stopPropagation()}>
        <IconButton icon={MessageCircle} label="Message" onClick={() => openDm(user.id).catch(fail)} />
        <IconButton icon={Phone} label={user.online ? 'Call' : 'Offline'} onClick={() => callFriend(user.id)} disabled={!user.online} />
        <IconButton icon={PictureInPicture2} label="Pop out" onClick={() => popFriend(user.id)} />
        <IconButton icon={MoreHorizontal} label="More" onClick={e => personMenu(e, user)} />
      </div>
    </div>
  );
}

// Pop a friend's chat into its own window without opening it here first.
export async function popFriend(id) {
  const dm = getState().convs.find(c => c.kind === 'dm' && c.other === id);
  if (dm) return popOut(null, null, dm.id);
  try { const { conv } = await post(`/api/dm/${id}`); await refresh(); popOut(null, null, conv); } catch (e) { fail(e); }
}

export async function callFriend(id) {
  try { const { conv } = await post(`/api/dm/${id}`); await refresh(); openConv(conv); await join(conv); } catch (e) { fail(e); }
}

function personMenu(e, user) {
  openMenu(e, [
    { label: 'Message', icon: MessageCircle, onClick: () => openDm(user.id).catch(fail) },
    { label: 'Call', icon: Phone, onClick: () => callFriend(user.id), disabled: !user.online },
    { label: 'Pop out', icon: PictureInPicture2, onClick: () => popFriend(user.id) },
    '-',
    { label: 'Remove friend', icon: UserMinus, danger: true, onClick: async () => { if (await confirmDialog({ title: `Remove ${user.name}?`, text: 'Your chats stay on your computer. You can add them again with their code.', ok: 'Remove', danger: true })) api(`/api/friends/${user.id}`, { method: 'DELETE' }).then(refresh, fail); } },
    { label: 'Block', icon: Ban, danger: true, onClick: async () => { if (await confirmDialog({ title: `Block ${user.name}?`, text: 'They will not be able to reach you or message you.', ok: 'Block', danger: true })) post(`/api/friends/${user.id}/block`).then(refresh, fail); } },
  ]);
}

function PersonRow({ user }) {
  const act = (path, method = 'POST') => (method === 'DELETE' ? api(path, { method }) : post(path)).then(refresh, fail);
  return (
    <div className="person-row">
      <Avatar id={user.id} size={40} status={user.relation !== 'blocked'} />
      <div className="person-text">
        <strong>{user.name}</strong>
        <span>{user.relation === 'in' ? 'Wants to be friends' : user.relation === 'out' ? (user.online ? 'Request sent' : 'Request sent · delivered when they are online') : 'Blocked'}</span>
      </div>
      {user.relation === 'in' && <>
        <IconButton icon={Check} label="Accept" onClick={() => act(`/api/friends/${user.id}/accept`)} className="is-yes" />
        <IconButton icon={X} label="Decline" onClick={() => act(`/api/friends/${user.id}/decline`)} />
      </>}
      {user.relation === 'out' && <IconButton icon={X} label="Cancel request" onClick={() => act(`/api/friends/${user.id}`, 'DELETE')} />}
      {user.relation === 'blocked' && <IconButton icon={Undo2} label="Unblock" onClick={() => act(`/api/friends/${user.id}/unblock`)} />}
    </div>
  );
}

function AddFriend() {
  const me = useStore(s => s.me);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const send = async e => {
    e.preventDefault(); if (!code.trim()) return;
    setBusy(true);
    try {
      const r = await post('/api/friends', { code });
      setCode(''); await refresh();
      toast(r.rel === 'friend' ? 'You are friends now.' : 'Request sent. It arrives when they are online.');
      setState(s => ({ view: { ...s.view, tab: r.rel === 'friend' ? 'all' : 'pending' } }));
    } catch (err) { fail(err); } finally { setBusy(false); }
  };
  const copy = () => { navigator.clipboard.writeText(me.code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600); }); };
  return (
    <aside className="add-friend">
      <h2 className="display">Your code</h2>
      <p className="muted">Send it to a friend. Whoever has it can ask to be your friend; you decide.</p>
      <button className={`code-box ${copied ? 'is-copied' : ''}`} onClick={copy} aria-label="Copy your friend code">
        <code>{me.code}</code>
        <span className="code-copy">{copied ? <Check size={16} /> : <Copy size={16} strokeWidth={1.75} />}{copied ? 'Copied' : 'Copy'}</span>
      </button>
      <form className="code-form" onSubmit={send}>
        <label htmlFor="friend-code">Add a friend</label>
        <div className="input-row">
          <input id="friend-code" value={code} onChange={e => setCode(e.target.value)} placeholder="Paste their wolf-… code" autoComplete="off" spellCheck={false} />
          <button className="btn primary" disabled={busy || !code.trim()}><UserPlus size={16} strokeWidth={2} />Send</button>
        </div>
      </form>
      <img className="aside-art" src="/art/pair.webp" alt="" />
      <p className="fine">No account and no server: friends connect straight to each other, encrypted. Messages reach someone when both of you are online, or through another member of a group.</p>
    </aside>
  );
}
