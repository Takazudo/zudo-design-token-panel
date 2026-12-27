import fs from 'node:fs';
import path from 'node:path';

const ignored =
  /^(node_modules|worktrees|dist|out|coverage|vendor|build|fixtures?|__fixtures__|test-results|playwright-report|cache|target|generated|__inbox|_temp-resource)$/;
export function inventory(root = '.') {
  const roots = [],
    manifests = [],
    review = [];
  function scan(dir, template = false) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    if (dir !== root && entries.some((e) => e.name === '.git')) return;
    for (const e of entries) {
      const file = path.join(dir, e.name);
      if (e.isDirectory() && !ignored.test(e.name) && !e.name.startsWith('.'))
        scan(file, template || /^(templates?|starters?|examples?)$/.test(e.name));
      if (!e.isFile()) continue;
      if (template) {
        if (e.name === 'package.json') review.push({ file, kind: 'template' });
        continue;
      }
      if (['pnpm-lock.yaml', 'package-lock.json'].includes(e.name))
        roots.push({ dir, manager: e.name.startsWith('pnpm') ? 'pnpm' : 'npm' });
      if (e.name === 'ZUDO_DEPS_PINS.md') review.push({ file, kind: 'generated pins' });
      if (e.name === 'pnpm-workspace.yaml')
        for (const [, kind] of fs.readFileSync(file, 'utf8').matchAll(/^(catalogs?|overrides):/gm))
          review.push({ file, kind });
      if (e.name === 'package.json') {
        const original = fs.readFileSync(file, 'utf8');
        const data = JSON.parse(original);
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error(file);
        manifests.push({ file, original, data });
        if (data.overrides || data.pnpm?.overrides) review.push({ file, kind: 'overrides' });
      }
    }
  }
  scan(root);
  return { roots, manifests, review };
}

const version =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\w-]+(?:\.[\w-]+)*))?(?:\+[\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*)?$/;
function parse(v) {
  const m = typeof v === 'string' && v.match(version);
  if (!m || v.includes('_')) return;
  const pre = m[4]?.split('.') ?? [];
  if (pre.some((x) => /^0\d+$/.test(x))) return;
  return { core: m.slice(1, 4), pre };
}
function compare(a, b) {
  const x = parse(a),
    y = parse(b);
  const left = x.core.concat(x.pre),
    right = y.core.concat(y.pre);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const l = left[i],
      r = right[i];
    if (l === r) continue;
    if (!l) return i === 3 ? 1 : -1;
    if (!r) return i === 3 ? -1 : 1;
    const ln = /^\d+$/.test(l),
      rn = /^\d+$/.test(r);
    if (ln !== rn) return ln ? -1 : 1;
    return (ln ? BigInt(l) < BigInt(r) : l < r) ? -1 : 1;
  }
  return 0;
}
export function choose(spec, meta) {
  const prefix = spec.match(/^[~^]?/)[0],
    current = spec.slice(prefix.length),
    v = parse(current);
  if (!v) return { reason: 'preserve' };
  const tags = meta?.['dist-tags'],
    versions = meta?.versions;
  if (
    !versions ||
    !tags ||
    !parse(tags.latest) ||
    parse(tags.latest).pre.length ||
    !Object.hasOwn(versions, tags.latest)
  )
    throw Error('Invalid registry response');
  const published = Object.keys(versions).filter(parse).sort(compare);
  const line = v.pre[0];
  const latest = tags.latest;
  const candidate = line
    ? published
        .filter((p) => parse(p).pre[0] === line && parse(p).core.join('.') === v.core.join('.'))
        .at(-1)
    : latest;
  const stale = line
    ? tags[line] !== candidate
    : published.filter((p) => !parse(p).pre.length).at(-1) !== latest;
  if (line && published.some((p) => !parse(p).pre.length && compare(p, current) > 0))
    return { reason: 'graduation decision required', stale, candidate };
  if (!candidate || compare(candidate, current) <= 0) return { reason: 'current or ahead', stale };
  return { next: prefix + candidate, reason: line ? 'same prerelease line' : 'latest', stale };
}

export async function plan(
  tree,
  filters = [],
  lookup = async (name) => {
    const res = await fetch('https://registry.npmjs.org/' + encodeURIComponent(name), {
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw Error(name + ' HTTP ' + res.status);
    return res.json();
  },
) {
  const cache = new Map(),
    changes = [],
    review = [...tree.review];
  for (const { file, data } of tree.manifests) {
    for (const section of [
      'dependencies',
      'devDependencies',
      'optionalDependencies',
      'peerDependencies',
    ]) {
      const deps = section in data ? data[section] : {};
      if (!deps || typeof deps !== 'object' || Array.isArray(deps)) throw Error(file);
      for (const [name, spec] of Object.entries(deps)) {
        if (typeof spec !== 'string') throw Error(file);
        const item = { file, section, name, spec };
        if (section === 'peerDependencies' || spec.startsWith('catalog:')) {
          review.push(item);
          continue;
        }
        if (
          !name.startsWith('@takazudo/') ||
          (filters.length && !filters.includes('all') && !filters.includes(name))
        )
          continue;
        if (parse(spec.replace(/^[~^]/, '')) && !cache.has(name))
          cache.set(name, await lookup(name));
        changes.push({ ...item, ...choose(spec, cache.get(name)) });
      }
    }
  }
  return { roots: tree.roots, changes, review };
}
export function apply(tree, changes) {
  const edits = [];
  for (const { file, data, original } of tree.manifests) {
    const rows = changes.filter((c) => c.file === file && c.next);
    if (!rows.length) continue;
    if (!fs.lstatSync(file).isFile() || fs.readFileSync(file, 'utf8') !== original)
      throw Error('Manifest changed: ' + file);
    const copy = structuredClone(data);
    for (const { section, name, next, spec } of rows) {
      if (copy[section][name] !== spec) throw Error(file);
      copy[section][name] = next;
    }
    edits.push([file, JSON.stringify(copy, null, original.match(/^([ \t]+)"/m)?.[1] ?? 2) + '\n']);
  }
  for (const [file, text] of edits) fs.writeFileSync(file, text);
}
export async function run(args, tree = inventory(), lookup) {
  const filters = args.filter((a) => !a.startsWith('--'));
  if (
    args.some(
      (a) =>
        !['--json', '--apply', '--dry-run', 'all'].includes(a) && !/^@takazudo\/[\w.-]+$/.test(a),
    )
  )
    throw Error('Invalid option or package');
  const result = await plan(tree, filters, lookup);
  if (args.includes('--apply') && !args.includes('--dry-run')) apply(tree, result.changes);
  return result;
}
if (import.meta.main) {
  const args = process.argv.slice(2),
    result = await run(args);
  if (args.includes('--json')) console.log(JSON.stringify(result));
  else console.dir(result, { depth: null, maxArrayLength: null });
}
