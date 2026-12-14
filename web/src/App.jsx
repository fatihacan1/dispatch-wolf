import { Wordmark } from './components/ui.jsx';
import React, { useEffect, useState } from 'react';
import './lib/keys.js';
import { useStore, connect } from './lib/store.js';
import { startRail } from './lib/rail.js';
import { Sidebar } from './components/Sidebar.jsx';
import { Home } from './components/Home.jsx';
import { Chat, ChannelNameHost } from './components/Chat.jsx';
import { ConfirmHost, MenuHost, Toasts } from './components/ui.jsx';
import { PopoutHost } from './components/Popout.jsx';
import { NewGroup, Settings, Lightbox, IncomingCall, Welcome } from './components/Dialogs.jsx';

export default function App() {
  const ready = useStore(s => s.ready);
  const error = useStore(s => s.error);
  const view = useStore(s => s.view);
  const updateReady = useStore(s => s.updateReady);
  const welcomed = useStore(s => s.welcomed || localStorage.getItem('wolf.welcomed') === '1' || (s.me && s.me.name !== 'Someone'));
  const [dialog, setDialog] = useState(null);
  useEffect(() => { connect(); startRail(); }, []);
  useEffect(() => { const open = () => setDialog('settings'); window.addEventListener('wolf:settings', open); return () => window.removeEventListener('wolf:settings', open); }, []);
  if (!ready) return <div className="boot">{error ? <p>Wolf is not answering: {error}</p> : <Wordmark big pulse />}</div>;
  if (!welcomed) return <Welcome />;
  return (
    <div className="app">
      <Sidebar onNewGroup={() => setDialog('group')} onSettings={() => setDialog('settings')} />
      <main className="main" key={view.kind === 'chat' ? view.conv : 'home'}>
        {view.kind === 'chat' ? <Chat convId={view.conv} channelId={view.channel} /> : <Home />}
      </main>
      {dialog === 'group' && <NewGroup onClose={() => setDialog(null)} />}
      {dialog === 'settings' && <Settings onClose={() => setDialog(null)} />}
      <IncomingCall />
      <PopoutHost />
      <Lightbox />
      <ConfirmHost />
      <ChannelNameHost />
      <MenuHost />
      <Toasts />
      {updateReady && <div className="update-bar" role="status"><span>A new Wolf is ready. It loads when the call ends.</span><button className="btn primary" onClick={() => location.reload()}>Reload now</button></div>}
    </div>
  );
}
