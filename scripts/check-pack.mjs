import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';

const root = new URL('../', import.meta.url);
const targets = (value) =>
  typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(targets) : [];
const manifest = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
const [pack] = JSON.parse(
  execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']})
);
const files = new Set(pack.files.map((file) => file.path));
const entrypoints = [manifest.main, manifest.types, ...targets(manifest.exports)].filter(Boolean);
let checked = 0;
for (const target of entrypoints) {
  if (target.includes('*')) continue;
  if (!target.startsWith('./')) throw Error('Unchecked package entry: ' + target);
  if (!files.has(target.slice(2))) throw Error(manifest.name + ' packed entry missing: ' + target);
  checked += 1;
}
for (const required of ['LICENSE', 'README.md', 'ontologies/scene-effects.ttl']) if (!files.has(required)) throw Error(manifest.name + ' packs no ' + required);
for (const forbiddenPrefix of ['scripts/', 'test-deps/']) {
  for (const path of files) {
    if (path.startsWith(forbiddenPrefix)) throw Error(manifest.name + ' packs forbidden path: ' + path);
  }
}
console.log(JSON.stringify({package: manifest.name, files: files.size, checkedEntrypoints: checked, developmentAndBuiltExportsPresent: true}));
