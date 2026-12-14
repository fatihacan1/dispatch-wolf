// End-to-end tests of Wolf nodes on a private local DHT (no internet needed).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import createTestnet from 'hyperdht/testnet.js';
import { Wolf, decodeCode, encodeCode, dmId } from '../server/wolf.js';

let testnet; const nodes = []; const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wolf-test-'));
const until = async (fn, ms = 15000, what = 'condition') => {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { if (await fn()) return; } catch {} await new Promise(r => setTimeout(r, 50)); }
  throw new Error('timed out waiting for ' + what);
};
async function node(name, dir = path.join(root, name)) {
  const d = await new Wolf({ dir, bootstrap: testnet.bootstrap, name }).start();
  d.setProfile({ name });
  nodes.push(d); return d;
}
const msgs = (d, channel) => d.db.all('SELECT * FROM messages WHERE channel=? ORDER BY ts', channel);

before(async () => { testnet = await createTestnet(3); });
after(async () => { for (const n of nodes) await n.stop().catch(() => {}); await testnet.destroy(); fs.rmSync(root, { recursive: true, force: true }); });

let A, B, C;
test('friend codes round-trip', () => {
  const hex = crypto.randomBytes(32).toString('hex');
  assert.equal(decodeCode(encodeCode(hex)), hex);
  assert.equal(decodeCode('  add me: ' + encodeCode(hex) + ' '), hex);
  assert.equal(decodeCode(hex), hex);
  assert.equal(decodeCode('nonsense'), null);
});

test('a friend request is accepted and both see each other online', async () => {
  A = await node('ada'); B = await node('bo');
  A.addFriend(B.code);
  await until(() => B.relation(A.id) === 'in', 20000, 'request to arrive');
  assert.equal(A.relation(B.id), 'out');
  assert.equal(B.db.get('SELECT name FROM users WHERE id=?', A.id).name, 'ada');
  B.acceptFriend(A.id);
  await until(() => A.relation(B.id) === 'friend', 10000, 'accept to arrive');
  assert.ok(A.online(B.id) && B.online(A.id));
});

test('DM messages, edits, deletes and reactions reach the other side', async () => {
  const conv = dmId(A.id, B.id);
  assert.ok(A.isMember(conv, B.id));
  const e = A.send(conv, { body: 'hello bo' });
  await until(() => msgs(B, conv).length === 1, 5000, 'message');
  assert.equal(msgs(B, conv)[0].body, 'hello bo');
  B.react(conv, e.id, '🔥', true);
  await until(() => A.db.get('SELECT active FROM reactions WHERE msg=? AND user=?', e.id, B.id)?.active === 1, 5000, 'reaction');
  A.edit(conv, e.id, 'hello bo!');
  await until(() => msgs(B, conv)[0].body === 'hello bo!' && msgs(B, conv)[0].edited > 0, 5000, 'edit');
  // Someone else cannot edit my message.
  B.edit(conv, e.id, 'hacked');
  await new Promise(r => setTimeout(r, 300));
  assert.equal(msgs(A, conv)[0].body, 'hello bo!');
  const e2 = B.send(conv, { body: 'oops' });
  await until(() => msgs(A, conv).length === 2, 5000, 'second');
  B.remove(conv, e2.id);
  await until(() => msgs(A, conv).find(m => m.id === e2.id).deleted === 1, 5000, 'delete');
});

test('forged events are refused', () => {
  const conv = dmId(A.id, B.id);
  const e = B.sign(conv, 'msg', { channel: conv, body: 'real' });
  const forged = { ...e, b: JSON.stringify({ channel: conv, body: 'fake' }) };
  assert.equal(A.receive(forged, B.id), false);
  assert.equal(A.receive({ ...e, author: A.id }, B.id), false);
});

test('a group with someone who is not your friend: messages, channels, history for newcomers', async () => {
  C = await node('cem');
  A.addFriend(C.code);
  await until(() => C.relation(A.id) === 'in', 20000, 'request to cem');
  C.acceptFriend(A.id);
  await until(() => A.relation(C.id) === 'friend', 10000, 'cem accepts');
  const g = A.createGroup('wolf night', [B.id]);
  A.send(g, { body: 'before cem joined' });
  await until(() => B.isMember(g, B.id) && msgs(B, g).length === 1, 10000, 'bo gets group');
  const ch = B.createChannel(g, 'Clips And Stuff');
  await until(() => A.db.get('SELECT name FROM channels WHERE id=?', ch)?.name === 'clips-and-stuff', 5000, 'channel');
  A.addToGroup(g, C.id);
  await until(() => C.isMember(g, C.id) && msgs(C, g).length === 1, 15000, 'cem gets history');
  assert.equal(C.db.get('SELECT name FROM convs WHERE id=?', g).name, 'wolf night');
  assert.ok(C.db.get('SELECT 1 AS x FROM channels WHERE id=?', ch));
  // B and C are not friends but share the group: they connect and talk directly.
  await until(() => B.online(C.id) && C.online(B.id), 20000, 'bo and cem connect');
  C.send(g, { channel: ch, body: 'hi from cem' });
  await until(() => msgs(B, ch).length === 1, 5000, 'cem msg at bo');
  assert.equal(B.relation(C.id), 'none');
});

test('messages sent while someone is away arrive when they come back', async () => {
  const g = A.db.get(`SELECT id FROM convs WHERE kind='group'`).id;
  const dir = C.dir;
  await C.stop(); nodes.splice(nodes.indexOf(C), 1);
  await until(() => !A.online(C.id), 15000, 'cem offline');
  A.send(g, { body: 'while you were out' });
  B.send(g, { body: 'me too' });
  C = await node('cem', dir);
  await until(() => msgs(C, g).some(m => m.body === 'while you were out') && msgs(C, g).some(m => m.body === 'me too'), 30000, 'catch up');
});

test('files are fetched from a peer and verified', async () => {
  const conv = dmId(A.id, B.id);
  const data = crypto.randomBytes(300 * 1024);
  const f = A.saveFile(data, 'noise.bin', 'application/octet-stream');
  A.send(conv, { body: '', files: [f] });
  await until(() => B.hasFile(f.hash), 15000, 'auto fetch');
  assert.ok(fs.readFileSync(B.filePath(f.hash)).equals(data));
});

test('voice presence and call signals go to chat members only', async () => {
  const conv = dmId(A.id, B.id);
  const got = [];
  B.on('rtc', r => got.push(r));
  A.setVoice(conv, { mic: true });
  await until(() => B.voiceState()[conv]?.[A.id]?.mic === true, 5000, 'voice state');
  A.signal(conv, B.id, { sdp: 'x' });
  await until(() => got.length === 1 && got[0].from === A.id, 5000, 'signal');
  A.signal(conv, C.id, { sdp: 'nope' }); // C is not in this DM
  A.setVoice(conv, null);
  await until(() => !B.voiceState()[conv], 5000, 'left');
});

test('removing a friend propagates', async () => {
  B.removeFriend(A.id);
  await until(() => A.relation(B.id) === 'none', 10000, 'unfriend');
});
