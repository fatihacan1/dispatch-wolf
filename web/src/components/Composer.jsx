import React, { useEffect, useRef, useState } from 'react';
import { Plus, Smile, SendHorizontal, X, FileText, CornerUpLeft } from 'lucide-react';
import { useStore, getState, wsSend, fail, userById, typingUsers, markRead } from '../lib/store.js';
import { post, upload, imageSize } from '../lib/api.js';
import { bytes, plain } from '../lib/format.jsx';
import { IconButton } from './ui.jsx';
import { EmojiPicker } from './EmojiPicker.jsx';
import { grow } from './Messages.jsx';

const drafts = {};

export function Composer({ conv, channel, placeholder, reply, clearReply, onEditLast, filesRef }) {
  const [text, setText] = useState(drafts[channel] || '');
  const [files, setFiles] = useState([]); // {id, file, progress, meta, error, preview}
  const [picker, setPicker] = useState(null);
  const ref = useRef(); const fileInput = useRef(); const lastTyping = useRef(0);
  useEffect(() => { setText(drafts[channel] || ''); setFiles([]); ref.current?.focus(); }, [channel]);
  useEffect(() => { drafts[channel] = text; if (ref.current) grow(ref.current); }, [text, channel]);
  useEffect(() => { if (reply) ref.current?.focus(); }, [reply]);
  // Let the chat (drag and drop, paste) hand files to the composer.
  useEffect(() => { if (filesRef) filesRef.current = addFiles; });

  async function addFiles(list) {
    for (const file of list) {
      const id = Math.random().toString(36).slice(2);
      const preview = file.type.startsWith('image/') ? URL.createObjectURL(file) : null;
      setFiles(f => [...f, { id, file, progress: 0, preview }]);
      try {
        const [meta, size] = await Promise.all([upload(file, p => setFiles(f => f.map(x => x.id === id ? { ...x, progress: p } : x))), imageSize(file)]);
        setFiles(f => f.map(x => x.id === id ? { ...x, progress: 1, meta: { ...meta, ...size } } : x));
      } catch (e) { setFiles(f => f.map(x => x.id === id ? { ...x, error: e.message } : x)); }
    }
  }
  const ready = files.every(f => f.meta || f.error);
  async function send() {
    const body = text.trim();
    const metas = files.filter(f => f.meta).map(f => f.meta);
    if ((!body && !metas.length) || !ready) return;
    setText(''); drafts[channel] = ''; files.forEach(f => f.preview && URL.revokeObjectURL(f.preview)); setFiles([]); clearReply();
    try { await post('/api/messages', { conv, channel, body, reply: reply?.id, files: metas }); markRead(channel); }
    catch (e) { fail(e); setText(body); }
  }
  const onKey = e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); return; }
    if (e.key === 'Escape' && reply) { clearReply(); return; }
    if (e.key === 'ArrowUp' && !text) { e.preventDefault(); onEditLast(); }
  };
  const onChange = e => {
    setText(e.target.value);
    if (Date.now() - lastTyping.current > 3000 && e.target.value) { lastTyping.current = Date.now(); wsSend({ t: 'typing', conv, channel }); }
  };
  const insert = emoji => {
    const el = ref.current; const s = el.selectionStart ?? text.length, en = el.selectionEnd ?? text.length;
    setText(text.slice(0, s) + emoji + text.slice(en));
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(s + emoji.length, s + emoji.length); });
  };
  const replyTo = useStore(() => reply ? userById(reply.author).name : null);

  return (
    <div className="composer-wrap">
      <Typing channel={channel} />
      <div className={`composer ${reply ? 'has-reply' : ''}`}>
        {reply && <div className="reply-bar"><CornerUpLeft size={14} strokeWidth={1.75} /><span>Replying to <b>{replyTo}</b></span><span className="reply-snip">{plain(reply.body)}</span><IconButton icon={X} size={15} label="Cancel reply" onClick={clearReply} /></div>}
        {files.length > 0 && <div className="pending-files">{files.map(f => (
          <div key={f.id} className={`pending-file ${f.error ? 'is-error' : ''}`} title={f.error || f.file.name}>
            {f.preview ? <img src={f.preview} alt="" width={116} height={76} /> : <FileText size={26} strokeWidth={1.5} />}
            <span className="pf-name">{f.file.name}</span><span className="pf-size">{f.error ? 'Could not upload' : bytes(f.file.size)}</span>
            {!f.meta && !f.error && <i className="pf-progress" style={{ transform: `scaleX(${f.progress})` }} />}
            <IconButton icon={X} size={14} label="Remove" className="pf-x" onClick={() => setFiles(x => x.filter(y => y.id !== f.id))} />
          </div>))}</div>}
        <div className="composer-row">
          <IconButton icon={Plus} label="Attach files" onClick={() => fileInput.current.click()} />
          <input ref={fileInput} type="file" multiple hidden onChange={e => { addFiles([...e.target.files]); e.target.value = ''; }} />
          <textarea ref={ref} rows={1} value={text} onChange={onChange} onKeyDown={onKey} placeholder={placeholder} aria-label={placeholder}
            onPaste={e => { const fs = [...e.clipboardData.files]; if (fs.length) { e.preventDefault(); addFiles(fs); } }} />
          <IconButton icon={Smile} label="Emoji" onClick={e => setPicker(e.currentTarget.getBoundingClientRect())} />
          <button className={`send ${text.trim() || files.length ? 'is-ready' : ''}`} onClick={send} disabled={!ready} aria-label="Send"><SendHorizontal size={18} strokeWidth={1.75} /></button>
        </div>
      </div>
      {picker && <EmojiPicker anchor={picker} onPick={insert} onClose={() => setPicker(null)} />}
    </div>
  );
}

function Typing({ channel }) {
  const users = useStore(() => typingUsers(channel));
  const names = users.map(u => userById(u).name);
  const text = !names.length ? '' : names.length === 1 ? `${names[0]} is typing` : names.length === 2 ? `${names[0]} and ${names[1]} are typing` : 'Several people are typing';
  return <div className={`typing ${names.length ? 'is-on' : ''}`} aria-live="polite">{names.length > 0 && <span className="typing-text">{text}</span>}</div>;
}
export { getState };
