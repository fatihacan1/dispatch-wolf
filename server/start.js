// npm run wolf: start this computer's Wolf node and its page on 127.0.0.1:3260.
// WOLF_DATA and WOLF_PORT let a second person (or a test) run on the same machine.
import path from 'node:path';
import fs from 'node:fs';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Wolf } from './wolf.js';
import { createHttp } from './http.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.join(here, '..');
const dist = path.join(repo, 'web', 'dist');
const dir = path.resolve(process.env.WOLF_DATA || path.join(repo, 'data'));
const port = Number(process.env.WOLF_PORT || 3260);

if (!fs.existsSync(path.join(dist, 'index.html')) || process.env.WOLF_BUILD) {
  console.log('Building the Wolf page…');
  execSync('npm run build', { cwd: repo, stdio: 'inherit' });
}
const wolf = await new Wolf({ dir }).start();
const http = await createHttp(wolf, { root: dist, port, log: l => console.log(l) });
console.log(`Wolf is up on http://127.0.0.1:${http.port} (${wolf.profile().name}, ${wolf.code})`);
const quit = async () => { await http.close(); await wolf.stop(); process.exit(0); };
process.on('SIGINT', quit); process.on('SIGTERM', quit);
