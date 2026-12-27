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
// Extract only root registration fields. Keep quoted descriptions opaque while
// splitting flow mappings, and decode YAML escapes before comparing identifiers.
function scalar(value) {
  if (value.startsWith("'")) return value.slice(1, -1).replaceAll("''", "'");
  if (!value.startsWith('"')) return value;
  return value
    .slice(1, -1)
    .replace(/\\\r?\n[ \t]*/g, '')
    .replace(/\\(x[\da-fA-F]{2}|u[\da-fA-F]{4}|U[\da-fA-F]{8}|.)/g, (_, escape) =>
      escape.length === 1 ? escape : String.fromCodePoint(parseInt(escape.slice(1), 16)),
    );
}
// Split at the outer mapping level only. Block indentation is relative to
// the first field, and a flow comment may contain quotes or delimiters.
function rootFields(front) {
  const lines = front.split(/\r?\n/).filter((line) => !/^\s*(#.*)?$/.test(line));
  if (!lines.length) return [];
  const indent = lines[0].match(/^ */)[0];
  if (!lines[0].trimStart().startsWith('{')) {
    if (lines.some((line) => !line.startsWith(indent)))
      throw Error('Inconsistent frontmatter indentation');
    return lines
      .map((line) => line.slice(indent.length))
      .join('\n')
      .split(/\n(?=\S)/);
  }
  const fields = [];
  const flow = lines.join('\n').trimStart();
  let depth = 0,
    quote = '',
    field = '';
  for (let i = 0; i < flow.length; i++) {
    const c = flow[i];
    if (quote) {
      field += c;
      if (quote === '"' && c === '\\') field += flow[++i];
      else if (c === quote) quote = '';
      continue;
    }
    if (c === '#' && /\s/.test(flow[i - 1])) {
      while (i < flow.length && flow[i] !== '\n') i++;
      field += ' ';
      continue;
    }
    if ((c === '"' || c === "'") && /[\s:{,\[]/.test(flow[i - 1])) quote = c;
    if ('{['.includes(c)) {
      depth++;
      if (depth === 1) continue;
    }
    if ('}]'.includes(c)) depth--;
    if ((depth === 1 && c === ',') || (depth === 0 && c === '}')) {
      if (field.trim()) fields.push(field);
      field = '';
    } else field += c;
  }
  if (depth || quote || field.trim()) throw Error('Unsupported flow mapping');
  return fields;
}
function* declaredNames(front) {
  for (const field of rootFields(front)) {
    const match = field
      .trim()
      .match(/^("(?:\\.|[^"\\])*"|'(?:''|[^'])*'|[\w.-]+)\s*:\s*([\s\S]*)$/);
    if (!match) throw Error('Unsupported skill frontmatter field');
    if (scalar(match[1]) !== 'name') continue;
    const value = match[2]
      .replace(/^[>|][\d+-]*[^\n]*\n/, '')
      .trim()
      .replace(/\s+#.*$/, '');
    const name = scalar(value).trim();
    if (!/^[\w.-]+$/.test(name)) throw Error('Unsupported skill name');
    yield name;
  }
}
for (const client of ['agents', 'codex', 'claude', 'grok']) {
  const dir = '.' + client + '/skills';
  if (!existsSync(dir)) continue;
  for (const entry of readdirSync(dir, { recursive: true })) {
    if (!/(^|\/)SKILL\.md$/.test(entry)) continue;
    const path = join(dir, entry);
    const front =
      read(path)
        .replace(/^\uFEFF/, '')
        .split(/^---[ \t]*\r?$/m)[1] ?? '';
    for (const name of declaredNames(front)) {
      if (
        [...names, 'make-release', 'l-make-release'].includes(name) &&
        (path !== file(client, name) || (!outputs.has(path) && client !== 'agents'))
      )
        throw Error('Duplicate registration: ' + path);
    }
  }
}
