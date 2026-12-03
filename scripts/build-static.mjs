import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';

const root = path.resolve(import.meta.dirname, '..');
const output = path.join(root, 'dist');
const read = file => readFile(path.join(root, file), 'utf8');
const copy = (file, options) => cp(path.join(root, file), path.join(output, file), options);
const manifest = { window: {} };
vm.runInNewContext(await read('assets/manifest.js'), manifest);

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
const index = await read('index.html');
await writeFile(path.join(output, 'index.html'), process.argv.includes('--sync')
  ? index : index.replace('data-progress-mode="sync"', 'data-progress-mode="local"'));

const games = manifest.window.ARCADE_GAMES.map(({ id }) => id);
await Promise.all([
  ...['favicon.svg', 'host.css', 'host.js', 'manifest.js', 'posters.js', 'sdk.js'].map(file => copy(`assets/${file}`)),
  ...games.flatMap(id => ['png', 'webp'].map(ext => copy(`assets/scenes/${id}.${ext}`))),
  ...games.flatMap(id => ['index.html', 'game.js', 'scene.json'].map(file => copy(`games/${id}/${file}`))),
  copy('games/shared', { recursive: true }),
  copy('assets/67js', {
    recursive: true,
    filter: source => source !== path.join(root, 'assets/67js/mcp'),
  }),
]);
