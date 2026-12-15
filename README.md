<p align="center"><img src="web/public/icon-192.png" width="112" height="112" alt="Wolf"></p>

<h1 align="center">Wolf</h1>

<p align="center"><b>Chat, calls and screen share with your friends, straight between your computers.</b></p>

<p align="center">A tool of <a href="https://github.com/fatihacan1/dispatch-app">Dispatch</a> · Node + React · peer to peer, no server · local page on port 3260</p>

No server and no accounts. Each person runs Wolf on their own machine. Friends find each other on the public
[Hyperswarm](https://github.com/holepunchto/hyperswarm) DHT by public key; the DHT punches through home routers,
and every connection is end-to-end encrypted (Noise).

## What it does

- **Friends**: share your friend code (`wolf-…`), paste theirs, accept. No usernames, no sign-up.
- **DMs and groups**, Discord style. Every chat can have extra **text channels** (tabs in the chat header).
- Messages with replies, edits, deletes, **reactions** (quick row on hover + full emoji picker), typing indicator,
  unread counts, markdown (`**bold**`, `*italic*`, `` `code` ``, code blocks, quotes, links).
- **Pictures and files**: drag and drop, paste, or attach (up to 512 MB). Files travel peer to peer and are checked by hash.
- **Calls**: voice, camera and **screen share** (720p to 1440p60, optional sound), mute, deafen, per-person volume,
  who-is-speaking glow, incoming call ring. **Pop out** a stream or camera into its own always-on-top window.
- **Profile photo**, name, about line, status (online, away, do not disturb, invisible).
- Inside Dispatch the page stays loaded behind other tabs (`keepAlive`), so calls go on, and the **rail icon shows
  who is talking** (their faces with an ember ring), ringing and unread counts.

## How it works

| Part | What |
| --- | --- |
| `server/wolf.js` | The node: ed25519 identity, friends, Hyperswarm connections, **signed chat events**, sync, file transfer |
| `server/http.js` | Local API and WebSocket for the page on `127.0.0.1:3260` (same-origin only) |
| `server/store.js` | SQLite (`node:sqlite`) in `data/` |
| `web/` | The page (React + Vite) |

Every chat change (message, edit, reaction, channel, member) is an event signed by its author. Peers keep their own
copy; when two members meet they compare per-author counts and trade what is missing, and new events are gossiped to
the chat's other online members. So a message reaches someone when they and any member who has it are online together.
Nobody can forge another person's message.

Calls are WebRTC between the browsers (mesh, fine for small groups). The Wolf node only carries the signalling.
Public STUN servers are used to find a direct path; on very strict networks set a TURN relay in Settings > Connection.

## Run

```bash
npm install
npm run wolf          # builds the page the first time, then http://127.0.0.1:3260
```

A second person on the same machine (for testing): `WOLF_DATA=data-2 WOLF_PORT=3261 npm run wolf`.

In Dispatch, install it from Tools > Market with one click. By hand, as a Dispatch tool (`~/.dispatch/custom-tools.json`):

```json
{ "id": "wolf", "name": "Wolf", "command": "npm run wolf", "cwd": "<this folder>", "page": "http://127.0.0.1:3260", "keepAlive": true, "autostart": true, "agents": true }
```

## Tests

- `npm test`: nodes on a private local DHT: friend request, DMs, edits and deletes, forged events refused, a group with
  someone who is not your friend, catching up after being offline, file transfer, call signalling, unfriending.
- `npm run test:e2e`: two real users in Chromium over the public DHT: friend request, DM, reaction, reply with a picture,
  typing, edit, group with a second channel, ringing, voice, camera, screen share, rail status inside a frame, pop-out.

## License

MIT. Use it, change it, ship it, sell it. See [LICENSE](LICENSE).
