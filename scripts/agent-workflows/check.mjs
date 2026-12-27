import {
  readdirSync,
  lstatSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  existsSync,
} from 'node:fs';
import { join, dirname } from 'node:path';
const names = ['l-release', 'l-release-audit', 'l-release-recover', 'l-zudo-bump', 'l-deps-bump'];
const file = (client, name) => `.${client}/skills/${name}/SKILL.md`;
function read(path) {
  for (let p = path; p !== '.'; p = dirname(p))
    if (lstatSync(p).isSymbolicLink()) throw Error(path);
  if (!lstatSync(path).isFile()) throw Error(path);
  return readFileSync(path, 'utf8');
}
for (const dir of ['.', 'doc', 'packages/zdtp']) {
  const body = read(join(dir, 'AGENTS.md'));
  if (
    !body.startsWith('# ') ||
    body.includes('CLAUDE.md') ||
    body.includes('@AGENTS.md') ||
    Buffer.byteLength(body) > 32768 ||
    read(join(dir, 'CLAUDE.md')) !== '@AGENTS.md\n'
  )
    throw Error(dir);
}
const outputs = new Map();
for (const name of names) {
  const source = file('agents', name);
  const body = read(source);
  const desc = body.match(/^description: (.+)$/m)?.[1];
  if (
    !body.startsWith(`---\nname: ${name}\n`) ||
    !desc ||
    body.includes('/SKILL.md') ||
    body.length < 250 ||
    existsSync(file('codex', name))
  )
    throw Error(source);
  for (const [client, alias] of [
    ['claude', name],
    ['grok', name],
    ...(name === 'l-release'
      ? [
          ['agents', 'make-release'],
          ['claude', 'l-make-release'],
        ]
      : []),
  ]) {
    const path = file(client, alias);
    outputs.set(
      path,
      `---
name: ${alias}
description: ${desc}
disable-model-invocation: true
---

Only on explicit invocation, read ../../../${source} (repository root: ${source}). Stop if missing. Follow it once, forwarding all arguments unchanged, including flags, quoting and order: $ARGUMENTS
`,
    );
  }
}
for (const [path, expected] of outputs) {
  if (process.argv.includes('--write')) {
    for (let p = path; p !== '.'; p = dirname(p))
      if (lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error(p);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, expected);
  }
  if (read(path) !== expected) throw Error('Stale adapter: ' + path);
}
for (const client of ['agents', 'codex', 'claude', 'grok']) {
  const dir = '.' + client + '/skills';
  if (!existsSync(dir)) continue;
  for (const entry of readdirSync(dir, { recursive: true })) {
    if (!/(^|\/)SKILL\.md$/.test(entry)) continue;
    const path = join(dir, entry);
    const front = read(path).split(/^---\s*$/m)[1] ?? '';
    for (const [, name] of front.matchAll(/^name:\s*['"]?([\w-]+)/gm)) {
      if (
        [...names, 'make-release', 'l-make-release'].includes(name) &&
        path !== file(client, name)
      )
        throw Error('Duplicate registration: ' + path);
    }
  }
}
