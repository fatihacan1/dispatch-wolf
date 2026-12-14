// Tells Dispatch what to show on Wolf's rail icon: who is talking in the call, unread count, ringing.
// Dispatch listens for {type:'dispatch:tool-status'} from the tool page. Outside Dispatch this does nothing.
import { subscribe, getState, userById, convTitle, convById, openConv } from './store.js';

let last = '';
export function startRail() {
  if (window.parent === window) return;
  const sendNow = () => {
    const s = getState();
    if (!s.ready) return;
    const call = s.call;
    const inCall = call ? [s.me.id, ...Object.keys(s.voice[call.conv] || {}).filter(u => u !== s.me.id)] : [];
    const people = inCall.map(id => { const u = userById(id); return { id, name: u.name, avatar: u.avatar ? `${location.origin}/api/files/${u.avatar}` : null, speaking: !!call?.speaking?.[id], muted: id === s.me.id ? !call.mic : s.voice[call.conv]?.[id]?.mic === false }; });
    const unread = s.convs.reduce((n, c) => n + c.channels.reduce((m, ch) => m + ch.unread, 0), 0);
    const status = {
      live: !!call,
      // My own state, for Dispatch's tray icon: talking, muted, deafened.
      me: call ? { speaking: !!call.speaking?.[s.me.id] && !!call.mic, muted: !call.mic, deafened: !!call.deaf } : null,
      title: call ? convTitle(convById(call.conv)) : '',
      people,
      speaking: people.filter(p => p.speaking).map(p => p.id),
      unread,
      ringing: s.ringing.length ? convTitle(convById(s.ringing[0])) : null,
      pending: s.users.filter(u => u.relation === 'in').length,
    };
    const json = JSON.stringify(status);
    if (json === last) return;
    last = json;
    window.parent.postMessage({ type: 'dispatch:tool-status', status }, '*');
  };
  subscribe(sendNow);
  // Dispatch may reload its shell; say it again every few seconds.
  setInterval(() => { last = ''; sendNow(); }, 5000);
  // Dispatch can ask the page to act (click on the rail call strip).
  window.addEventListener('message', e => {
    if (e.data?.type === 'dispatch:tool-command' && e.data.command === 'open-call') {
      const c = getState().call?.conv || getState().ringing[0];
      if (c) openConv(c);
    }
  });
}
