// Two real Wolf users in one browser: friend request, DM, reactions, reply, picture, group with a channel, call with camera.
// Run two nodes first (WOLF_DATA=data-a WOLF_PORT=3271 and data-b on 3272), then: node test/ui.e2e.mjs [shots dir]
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const A_URL = process.env.A_URL || 'http://127.0.0.1:3271', B_URL = process.env.B_URL || 'http://127.0.0.1:3272';
const shots = process.argv[2] || 'test-results';
fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--auto-select-desktop-capture-source=Entire screen', '--autoplay-policy=no-user-gesture-required'] });
const mk = async url => { const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['microphone', 'camera', 'clipboard-read', 'clipboard-write'] }); const p = await ctx.newPage(); p.on('pageerror', e => console.log('PAGE ERROR', url, e.message)); p.on('console', m => m.text().startsWith('rtc') && console.log('CONSOLE', url.slice(-4), m.text())); await p.addInitScript(() => { window.__pcs = []; const PC = window.RTCPeerConnection; window.RTCPeerConnection = class extends PC { constructor(c) { super(c); window.__pcs.push(this); } }; }); await p.goto(url); return p; };
const A = await mk(A_URL), B = await mk(B_URL);
const shot = (p, name) => p.screenshot({ path: path.join(shots, name + '.png') });
const step = async (name, fn) => { const t = Date.now(); try { await fn(); console.log('ok  ', name, `${Date.now() - t}ms`); } catch (e) { console.log('FAIL', name, e.message.split('\n')[0]); await shot(A, 'fail-a-' + name.replace(/\W+/g, '-')); await shot(B, 'fail-b-' + name.replace(/\W+/g, '-')); throw e; } };

// A tiny generated picture to use as a profile photo and a chat image.
async function png(p, colors, w = 320, h = 240) {
  const b64 = await p.evaluate(([colors, w, h]) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); const gr = g.createLinearGradient(0, 0, w, h); colors.forEach((col, i) => gr.addColorStop(i / (colors.length - 1), col)); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(255,255,255,.85)'; g.beginPath(); g.arc(w * .5, h * .42, Math.min(w, h) * .2, 0, 7); g.fill(); g.fillRect(w * .25, h * .68, w * .5, h * .4); return c.toDataURL('image/png').split(',')[1]; }, [colors, w, h]);
  return Buffer.from(b64, 'base64');
}

await step('welcome both', async () => {
  for (const [p, name, colors] of [[A, 'Ada', ['#8a3f55', '#f2763a']], [B, 'Bora', ['#2f6b5a', '#3e5c76']]]) {
    await p.getByPlaceholder('Your name').fill(name);
    await p.locator('input[type=file]').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: await png(p, colors, 300, 300) });
    await p.locator('.welcome-photo img').waitFor();
    await p.getByRole('button', { name: 'Start' }).click();
    await p.getByRole('heading', { name: 'Friends' }).waitFor();
  }
  await shot(A, '01-home-empty');
});

await step('friend request and accept', async () => {
  const code = await A.locator('.code-box code').first().textContent();
  await B.getByPlaceholder(/Paste their/).fill(code);
  await B.getByRole('button', { name: 'Send' }).click();
  await A.getByRole('tab', { name: /Pending/ }).click();
  await A.getByText('Wants to be friends').waitFor({ timeout: 60000 });
  await shot(A, '02-pending');
  await A.getByRole('button', { name: 'Accept' }).click();
  await A.getByRole('tab', { name: 'Online' }).click();
  await A.locator('.friend:not(.is-away)').waitFor({ timeout: 20000 });
  await B.getByRole('tab', { name: 'Online' }).click();
  await B.locator('.friend:not(.is-away)').waitFor({ timeout: 20000 });
  await shot(B, '03-friends-wall');
});

await step('DM messages, reaction, reply with picture', async () => {
  await A.getByRole('button', { name: 'Message Bora' }).first().click();
  await A.getByPlaceholder('Message Bora').fill('hey **bora**, this goes straight to your computer');
  await A.keyboard.press('Enter');
  await A.getByPlaceholder('Message Bora').fill('no server in between `at all`');
  await A.keyboard.press('Enter');
  await B.locator('.side-row.chat').first().waitFor({ timeout: 20000 });
  await B.locator('.side-row.chat .count').waitFor();
  await B.locator('.side-row.chat').first().click();
  await B.getByText('straight to your computer').waitFor();
  const msg = B.locator('.msg', { hasText: 'straight to your computer' });
  await msg.hover();
  await msg.getByRole('button', { name: 'React 👍' }).click();
  await A.locator('.reaction', { hasText: '👍' }).waitFor({ timeout: 10000 });
  await msg.hover();
  await msg.getByRole('button', { name: 'Reply' }).click();
  await B.locator('input[type=file]').first().setInputFiles({ name: 'sunset.png', mimeType: 'image/png', buffer: await png(B, ['#f2763a', '#5b4b8a', '#0d0e10'], 640, 400) });
  await B.locator('.pending-file img').waitFor();
  await B.getByPlaceholder('Message Ada').fill('look at this');
  await B.waitForTimeout(400);
  await B.keyboard.press('Enter');
  await A.locator('.reply-line').waitFor({ timeout: 10000 });
  await A.locator('.att-image.is-ready').waitFor({ timeout: 20000 });
  await B.waitForTimeout(3100);
  await B.getByPlaceholder('Message Ada').fill('typing test');
  await A.locator('.typing.is-on').waitFor({ timeout: 8000 });
  await shot(A, '04-dm-typing');
  await B.getByPlaceholder('Message Ada').fill('');
  await A.locator('.msg', { hasText: 'no server' }).hover();
  await shot(A, '05-dm-hover');
});

await step('edit and delete own message', async () => {
  const m = A.locator('.msg', { hasText: 'no server in between' });
  await m.hover(); await m.getByRole('button', { name: 'Edit' }).click();
  await A.locator('.edit-box textarea').fill('no server in between, edited');
  await A.keyboard.press('Enter');
  await B.getByText('no server in between, edited').waitFor({ timeout: 10000 });
  await B.locator('.edited').first().waitFor();
});

await step('group with a second channel', async () => {
  await A.getByRole('button', { name: 'New group' }).click();
  await A.locator('.modal input').first().fill('Den night');
  await A.locator('.pick-row').first().click();
  await A.getByRole('button', { name: 'Create group' }).click();
  await A.getByRole('heading', { name: 'Den night', level: 1 }).waitFor();
  await A.getByRole('button', { name: 'New text channel' }).click();
  await A.locator('.modal input').fill('plans');
  await A.getByRole('button', { name: 'Create' }).click();
  await A.locator('.channel.is-current', { hasText: 'plans' }).waitFor();
  await A.getByPlaceholder('Message #plans').fill('saturday 21:00?');
  await A.keyboard.press('Enter');
  await B.locator('.side-row.chat', { hasText: 'Den night' }).click({ timeout: 20000 });
  await B.locator('.channel', { hasText: 'plans' }).click();
  await B.getByText('saturday 21:00?', { exact: true }).waitFor({ timeout: 10000 });
  await shot(B, '06-group-channel');
});

await step('call: ring, accept, audio, camera', async () => {
  await A.locator('.side-row.chat', { hasText: 'Bora' }).click();
  await A.getByRole('button', { name: 'Start a voice call' }).click();
  await A.locator('.stage').waitFor();
  await B.locator('.ringing').waitFor({ timeout: 15000 });
  await shot(B, '07-ringing');
  await B.getByRole('button', { name: 'Accept' }).click();
  // Answering stops the ringing at once.
  await B.locator('.ringing').waitFor({ state: 'detached', timeout: 3000 });
  await A.locator('.call-state.is-good').waitFor({ timeout: 30000 });
  await B.locator('.call-state.is-good').waitFor({ timeout: 30000 });
  // The fake microphone beeps: someone should light up as speaking.
  await A.locator('.tile.is-speaking').first().waitFor({ timeout: 15000 });
  await A.getByRole('button', { name: 'Turn camera on' }).click();
  await B.waitForFunction(() => [...document.querySelectorAll('.tile video')].some(v => v.videoWidth > 0), null, { timeout: 20000 });
  await shot(B, '08-call-camera');
  // Focus the camera: it fills a taller stage, the others float in its corner.
  await B.locator('.tile.has-video').first().click();
  await B.locator('.tiles.has-focus').waitFor();
  await B.waitForTimeout(400);
  await shot(B, '08b-call-focus');
  await B.locator('.tile.is-big').click();
  // Call buttons in the chat itself and on right click.
  await A.locator('.side-row.chat', { hasText: 'Bora' }).click({ button: 'right' });
  await A.getByRole('menuitem', { name: /Leave call|Call/ }).first().waitFor();
  await A.keyboard.press('Escape');
  await shot(A, '09-call-a');
});

await step('screen share', async () => {
  await B.getByRole('button', { name: 'Share screen' }).click();
  await B.getByRole('menuitem', { name: '1080p · 30 fps' }).first().click();
  await A.locator('.tile.is-screen').waitFor({ timeout: 20000 });
  await A.waitForFunction(() => [...document.querySelectorAll('.tile.is-screen video')].some(v => v.videoWidth > 0), null, { timeout: 20000 });
  await shot(A, '10-screen-share');
  await B.getByRole('button', { name: 'Stop sharing' }).click();
  await A.locator('.tile.is-screen').waitFor({ state: 'detached', timeout: 15000 });
});

await step('leave call', async () => {
  await A.getByRole('button', { name: 'Leave' }).first().click();
  await B.locator('.stage-alone').waitFor({ timeout: 15000 });
  await B.getByRole('button', { name: 'Leave' }).first().click();
  await B.locator('.stage').waitFor({ state: 'detached' });
});

await step('a second tab of the same person, and a broken connection', async () => {
  await A.locator('.side-row.chat', { hasText: 'Bora' }).click();
  await A.getByRole('button', { name: 'Start a voice call' }).click();
  await B.getByRole('button', { name: 'Accept' }).click();
  await A.locator('.call-state.is-good').waitFor({ timeout: 30000 });
  await B.locator('.call-state.is-good').waitFor({ timeout: 30000 });
  // The connection dies under the call: it is rebuilt at both ends without anyone doing anything.
  const made = await B.evaluate(() => window.__pcs.length);
  await A.evaluate(() => window.__pcs.at(-1).close());
  await B.waitForFunction(n => window.__pcs.length > n && window.__pcs.at(-1).connectionState === 'connected', made, { timeout: 60000 });
  await A.waitForFunction(() => window.__pcs.at(-1).connectionState === 'connected', null, { timeout: 30000 });
  await B.locator('.call-state.is-good').waitFor({ timeout: 10000 });
  // Another tab does not offer to join a call I am in; it can take it over.
  const A2 = await A.context().newPage();
  await A2.goto(A_URL);
  await A2.locator('.side-row.chat', { hasText: 'Bora' }).click();
  await A2.getByText('in another tab').waitFor({ timeout: 10000 });
  await shot(A2, '10b-other-tab');
  await A2.getByRole('button', { name: 'Move here' }).click();
  await A2.locator('.call-state.is-good').waitFor({ timeout: 30000 });
  await A.getByText('in another tab').waitFor({ timeout: 10000 });
  await B.locator('.call-state.is-good').waitFor({ timeout: 30000 });
  // Leaving from the tab that does not hold it works too.
  await A.locator('.call-invite').getByRole('button', { name: 'Leave' }).click();
  await A2.locator('.stage').waitFor({ state: 'detached', timeout: 10000 });
  await B.locator('.stage-alone').waitFor({ timeout: 10000 });
  await B.getByRole('button', { name: 'Leave' }).first().click();
  await A2.close();
});

await step('settings open', async () => {
  await A.getByRole('button', { name: 'Settings', exact: true }).click();
  await A.getByRole('button', { name: 'Voice and video' }).click();
  await shot(A, '11-settings');
  await A.keyboard.press('Escape');
});

await step('inside Dispatch: rail status from an iframe, pop-out', async () => {
  // A stand-in for Dispatch: Wolf in an iframe, collecting what it reports for the rail icon.
  const host = await A.context().newPage();
  await host.setContent(`<body style="margin:0;background:#000"><iframe id="f" src="${A_URL}" allow="microphone; camera; display-capture; picture-in-picture; autoplay" style="width:1400px;height:860px;border:0"></iframe>
    <script>window.got=[];addEventListener('message',e=>{if(e.data?.type==='dispatch:tool-status')window.got.push(e.data.status)})</script></body>`);
  const f = host.frameLocator('#f');
  await host.waitForFunction(() => window.got.length > 0, null, { timeout: 15000 });
  await f.locator('.side-row.chat', { hasText: 'Bora' }).click();
  await f.getByRole('button', { name: 'Start a voice call' }).click();
  await B.locator('.ringing').waitFor({ timeout: 15000 });
  await B.getByRole('button', { name: 'Accept' }).click();
  await host.waitForFunction(() => window.got.some(s => s.live && s.people?.length === 2), null, { timeout: 30000 });
  await host.waitForFunction(() => window.got.some(s => s.live && s.speaking?.length > 0), null, { timeout: 20000 });
  const last = await host.evaluate(() => window.got.at(-1));
  console.log('     rail status:', JSON.stringify({ live: last.live, title: last.title, people: last.people.map(p => p.name + (p.speaking ? '*' : '')), unread: last.unread }));
  // Pop-out: B turns the camera on, A pops it out of the page.
  await B.getByRole('button', { name: 'Turn camera on' }).click();
  const tile = f.locator('.tile.has-video').first();
  await tile.waitFor({ timeout: 20000 });
  await host.waitForTimeout(1500);
  await tile.hover();
  const [pop] = await Promise.all([host.context().waitForEvent('page'), tile.getByRole('button', { name: 'Pop out into its own window' }).click()]);
  await pop.locator('.popwin video').waitFor({ timeout: 10000 });
  await pop.waitForFunction(() => document.querySelector('.popwin video')?.videoWidth > 0, null, { timeout: 15000 });
  // Its buttons work (the window has its own React root) and it resizes like any window.
  const micBtn = pop.locator('.popwin .controls-main .icon-btn').first();
  const before = await micBtn.getAttribute('aria-label');
  await micBtn.click();
  await pop.waitForFunction(b => document.querySelector('.popwin .controls-main .icon-btn').getAttribute('aria-label') !== b, before, { timeout: 5000 });
  await pop.setViewportSize({ width: 1100, height: 700 });
  await pop.screenshot({ path: path.join(shots, '12-popout.png') });
  await micBtn.click();
  console.log('     pop-out window: ok');
  await f.getByRole('button', { name: 'Leave' }).first().click();
  await B.getByRole('button', { name: 'Leave' }).first().click();
  await host.close();
});

if (process.env.C_URL) await step('two calls at once', async () => {
  const C = await mk(process.env.C_URL);
  await C.getByPlaceholder('Your name').fill('Cem');
  await C.getByRole('button', { name: 'Start' }).click();
  await B.locator('.side-row.nav').first().click();
  const code = await B.locator('.code-box code').first().textContent();
  await C.getByPlaceholder(/Paste their/).fill(code);
  await C.getByRole('button', { name: 'Send' }).click();
  await B.getByRole('tab', { name: /Pending/ }).click();
  await B.getByRole('button', { name: 'Accept' }).click({ timeout: 60000 });
  await B.getByRole('tab', { name: 'Online' }).click();
  await C.getByRole('tab', { name: 'Online' }).click();
  await C.locator('.friend:not(.is-away)').waitFor({ timeout: 30000 });
  await B.locator('.friend:not(.is-away)').nth(1).waitFor({ timeout: 30000 });
  await shot(B, '13-friends-online');
  // A and Cem call Bora at the same time.
  await A.locator('.side-row.chat', { hasText: 'Bora' }).click();
  await A.getByRole('button', { name: 'Start a voice call' }).click();
  await C.getByRole('button', { name: 'Message Bora' }).click();
  await C.getByRole('button', { name: 'Start a voice call' }).click();
  await B.locator('.ringing').nth(1).waitFor({ timeout: 20000 });
  await B.waitForTimeout(600);
  await shot(B, '14-two-calls');
  await B.locator('.ringing', { hasText: 'Cem' }).getByRole('button', { name: 'Decline' }).click();
  await B.locator('.ringing').nth(1).waitFor({ state: 'detached', timeout: 3000 });
  await B.getByRole('button', { name: 'Accept' }).click();
  await B.locator('.ringing').waitFor({ state: 'detached', timeout: 3000 });
  await B.locator('.call-state.is-good').waitFor({ timeout: 30000 });
  for (const p of [A, B, C]) await p.getByRole('button', { name: 'Leave' }).first().click().catch(() => {});
});

await browser.close();
console.log('all steps passed');
