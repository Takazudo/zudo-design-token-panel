import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { execFileSync, spawnSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { inventory, run, choose } from './resolve-bumps.mjs';
import { composite, audit } from './dependencies.mjs';
import { claim, decide, gates } from './round.mjs';
const read = (p) => fs.readFileSync(p, 'utf8');
function sandbox(t) {
  const root = fs.mkdtempSync(join(tmpdir(), 'zdtp-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function put(path, s) {
    const file = join(root, path);
    fs.mkdirSync(dirname(file), { recursive: true });
    fs.writeFileSync(file, s);
    return file;
  }
  return { root, put };
}
test('standalone checkout, scopes, imports, adapters and declared registrations', async (t) => {
  const { root, put } = sandbox(t);
  const files = [
    'AGENTS.md',
    'CLAUDE.md',
    'doc/AGENTS.md',
    'doc/CLAUDE.md',
    'packages/zdtp/AGENTS.md',
    'packages/zdtp/CLAUDE.md',
  ];
  for (const d of ['.agents', '.claude', '.grok'])
    for (const path of fs.readdirSync(d + '/skills', { recursive: true }))
      if (path.endsWith('SKILL.md')) files.push(d + '/skills/' + path);
  for (const f of files) put(f, read(f));
  const check = (...args) =>
    spawnSync(process.execPath, [resolve('scripts/agent-workflows/check.mjs'), ...args], {
      cwd: root,
      env: { HOME: root },
    }).status;
  assert.equal(check(), 0);
  for (let i = 0; i < 2; i++) {
    assert.equal(check('--write'), 0);
    for (const f of files) assert.equal(read(join(root, f)), read(f));
  }
  for (const f of files.filter((f) => read(f).includes('$ARGUMENTS'))) {
    const path = read(f).match(/read (\.\.\/\S+)/)[1];
    assert.match(read(resolve(dirname(f), path)), /^---\nname: l-/);
    assert.match(read(f), /unchanged.*\$ARGUMENTS/);
  }
  for (const f of [
    'doc/CLAUDE.md',
    'CLAUDE.md',
    'packages/zdtp/AGENTS.md',
    '.agents/skills/l-release/SKILL.md',
    '.grok/skills/l-release/SKILL.md',
  ]) {
    fs.unlinkSync(join(root, f));
    assert.notEqual(check(), 0);
    put(f, '@AGENTS.md\n@AGENTS.md\n');
    assert.notEqual(check(), 0);
    put(f, read(f));
  }
  put('.codex/skills/alternate/SKILL.md', '---\nname: "l-release"\n---\n');
  assert.notEqual(check(), 0);
  for (const [label, front] of [
    ['commented flow', '{description: alias, # first field\n name: l-release}'],
    ['indented block', '  description: alias\n  name: l-release'],
    ['quoted hash and flow delimiters', '{description: "alias # },", # },\n name: l-release}'],
    ['indented block with nested fields', '  metadata:\n    name: unrelated\n  name: l-release'],
  ]) {
    await t.test(label, () => {
      const alternate = '.codex/skills/alternate/SKILL.md';
      put(alternate, '---\n' + front.replace('l-release', 'unrelated') + '\n---\n');
      assert.equal(check(), 0);
      put(alternate, '---\n' + front + '\n---\n');
      assert.notEqual(check(), 0);
    });
  }
  put(
    '.codex/skills/alternate/SKILL.md',
    '---\n  name: unrelated\n  metadata:\n    name: l-release\n---\n',
  );
  assert.equal(check(), 0);
  put('.codex/skills/alternate/SKILL.md', '---\nname: &anchor l-release\n---\n');
  assert.notEqual(check(), 0);
  for (const front of [
    '"name": l-release',
    "'name': 'l-release'",
    '"na\\u006de": "l-\\x72elease"',
    '{description: ok, "name":"l-release"}',
    'name: >-\n  l-release',
    'name: |\n  l-release',
  ]) {
    for (const duplicate of [false, true]) {
      const body = duplicate ? front : front.replace('elease', 'elease-extra');
      put('.codex/skills/alternate/SKILL.md', '---\n' + body + '\n---\n');
      assert.equal(check() !== 0, duplicate, body);
    }
  }
});
test('both drift reports identify the checked out main revision', () => {
  const workflow = read('.github/workflows/consumer-drift.yml');
  assert.doesNotMatch(workflow, /(github|context)\.sha/);
  assert.equal(
    workflow.match(/id: panel-source\n +uses: actions\/checkout@.*\n +with:\n +ref: main/g)?.length,
    2,
  );
  assert.equal(workflow.match(/PROBE_COMMIT: .*steps\.panel-source\.outputs\.commit/g)?.length, 2);
  assert.ok(workflow.includes('${process.env.PROBE_COMMIT}'));
});
test('doc ingestion and pack allowlist', () => {
  assert.match(read('doc/zfb.config.ts'), /include: \['AGENTS.md'\]/);
  assert.ok(
    read('doc/src/content/docs/claude/instructions/agents.mdx')
      .trim()
      .endsWith(read('doc/AGENTS.md').trim()),
  );
  assert.deepEqual(JSON.parse(read('packages/zdtp/package.json')).files, [
    'dist',
    'README.md',
    'PORTABLE-CONTRACT.md',
    'CHANGELOG.md',
    'LICENSE',
  ]);
});
const meta = {
  'dist-tags': { latest: '1.2.0', next: '2.0.0-next.9' },
  versions: { '1.2.0': {}, '2.0.0-next.9': {}, '2.0.0-next.10': {} },
};
test('stable, stale prerelease tags, graduation, preserved specs', () => {
  for (const p of ['', '~', '^']) assert.equal(choose(p + '1.0.0', meta).next, p + '1.2.0');
  assert.equal(choose('2.0.0-next.9', meta).next, '2.0.0-next.10');
  assert.ok(choose('2.0.0-next.9', meta).stale);
  assert.match(choose('1.2.0-next.1', meta).reason, /decision/);
  for (const spec of [
    'workspace:*',
    'npm:other@1',
    'catalog:',
    'latest',
    '*',
    'file:x',
    'link:x',
    'git:x',
    'https://x',
    '2.0.0',
  ])
    assert.equal(choose(spec, meta).next, undefined);
});
test('nested roots, no dry writes, failed lookup, composite and advisory errors', async (t) => {
  const { root, put } = sandbox(t);
  const original = JSON.stringify({
    dependencies: { '@takazudo/a': '^1.0.0', '@takazudo/b': 'catalog:' },
    peerDependencies: { x: '*' },
  });
  const file = put('package.json', original);
  put('doc/package.json', original);
  put('doc/pnpm-lock.yaml', 'nested');
  put('pnpm-lock.yaml', 'root');
  put('ZUDO_DEPS_PINS.md', 'pins');
  put('fixtures/package.json', 'invalid');
  put('other/.git', 'gitdir');
  put('other/package.json', 'invalid');
  fs.symlinkSync(root, join(root, 'loop'));
  const tree = inventory(root);
  assert.equal(tree.roots.length, 2);
  assert.equal(tree.manifests.length, 2);
  const snapshot = () =>
    fs
      .readdirSync(root, { recursive: true })
      .filter((f) => fs.lstatSync(join(root, f)).isFile())
      .map((f) => [f, read(join(root, f))]);
  const before = snapshot();
  const result = await run(['--apply', '--dry-run', '--json', '@takazudo/a'], tree, () => meta);
  assert.equal(result.changes.length, 2);
  assert.equal(result.review.length, 5);
  await assert.rejects(
    run(['--apply'], tree, () => {
      throw Error('offline');
    }),
  );
  let calls = 0,
    writes = 0;
  const config = {
    root,
    lookup: () => {
      calls++;
      return meta;
    },
    inspect: () => ({ total: writes ? 0 : 2 }),
    review: () => new Map([[root, []]]),
    applyRoot: () => writes++,
  };
  await composite(config);
  assert.equal(calls, 1);
  assert.equal(writes, 0);
  assert.deepEqual(snapshot(), before);
  await run(['--apply', '@takazudo/a'], inventory(root), () => meta);
  assert.equal(JSON.parse(read(file)).dependencies['@takazudo/a'], '^1.2.0');
  put('package.json', original);
  put('doc/package.json', original);
  const report = await composite({ ...config, dryRun: false });
  assert.equal(calls, 2);
  assert.equal(writes, 1);
  assert.equal(report.before[0].total, 2);
  assert.equal(report.after[0].total, 0);
  for (const bad of [true, 42, null, [], {}]) {
    put('doc/package.json', JSON.stringify({ dependencies: { x: bad } }));
    await assert.rejects(run(['--apply'], inventory(root), () => meta));
    assert.equal(read(file), original);
  }
  const parse = (high, status = 0) =>
    audit(tree.roots[0], () => ({
      status,
      stdout: JSON.stringify({
        metadata: { vulnerabilities: { high, moderate: 0, critical: 0, info: 0, low: 0 } },
      }),
    }));
  for (const n of [null, '0', -1, undefined, 0.1]) assert.throws(() => parse(n));
  assert.equal(parse(1, 1).total, 1);
  assert.equal(parse(0).total, 0);
  assert.throws(() => audit(tree.roots[0], () => ({ status: 1, stdout: '{"error":"auth"}' })));
});
test('effective age settings and routing', () => {
  for (const dir of ['.', 'tools/cf-demos', 'tools/cf-doc-pr-preview']) {
    const file = read(join(dir, 'pnpm-workspace.yaml'));
    const minutes = Number(file.match(/^minimumReleaseAge: (\d+)$/m)[1]);
    const exclusions = file
      .split('minimumReleaseAgeExclude:\n')[1]
      .split(/\n[^ #\n]/)[0]
      .match(/^  - .+$/gm);
    assert.deepEqual(exclusions, [
      "  - '@takazudo/*'",
      ...(dir === 'tools/cf-demos' ? ['  - cf@1.4.0'] : []),
    ]);
    const ok = (name, h) => h * 60 >= minutes || name.startsWith('@takazudo/');
    assert.ok(
      ok('@takazudo/new', 1) && ok('normal', 25) && !ok('@other/new', 1) && !ok('create-new', 1),
    );
  }
  const workflow = (n) => read('.github/workflows/' + n + '.yml');
  for (const n of ['ci', 'cssmodules-pr-preview', 'pr-checks', 'zudowind-pr-preview'])
    assert.match(workflow(n), /pull_request:\n    branches:\n      - main\n      - develop/);
  for (const name of gates) assert.ok(workflow('ci').includes('name: ' + name));
  assert.doesNotMatch(workflow('ci'), /skip ci|labels|^    if:|paths:/m);
  for (const n of ['main', 'cssmodules', 'zudowind'])
    assert.match(workflow(n + '-deploy'), /if: github.ref == 'refs\/heads\/main'/);
  assert.match(workflow('release'), /push:\n    tags:/);
});
test('two independent contenders create a single Git claim', async (t) => {
  const { root } = sandbox(t);
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  git('init', '-q');
  git(
    '-c',
    'user.email=test@example.invalid',
    '-c',
    'user.name=Test',
    'commit',
    '--allow-empty',
    '-qm',
    'base',
  );
  const base = git('rev-parse', 'HEAD');
  const compete = () =>
    claim(
      {
        createOnly: async (ref, sha) => {
          try {
            await promisify(execFile)('git', ['update-ref', ref, sha, '0'.repeat(40)], {
              cwd: root,
            });
            return true;
          } catch {
            return false;
          }
        },
        read: (ref) => git('rev-parse', ref),
      },
      base,
    );
  const claims = await Promise.all([compete(), compete()]);
  assert.equal(claims.filter((c) => c.owner).length, 1);
  assert.equal(claims.find((c) => !c.owner).existing, base);
});
test('exact round evidence and interrupted second delivery', () => {
  const main = '1'.repeat(40),
    develop = '2'.repeat(40),
    head = '3'.repeat(40),
    accepted = '4'.repeat(40),
    later = '5'.repeat(40);
  const destinations = ['a@1', 'b@2'],
    checks = Object.fromEntries(gates.map((g) => [g, 'success']));
  const frozen = { head, base: main, develop, destinations };
  const pending = (id) => ({ id, state: 'absent', attempted: false, registryConfirmed: true });
  const round = {
    kind: 'release',
    target: 'main',
    head,
    main,
    develop,
    destinations,
    approval: { ...frozen, authorized: true },
    evidence: { ...frozen, checks },
    targets: destinations.map(pending),
  };
  const writes = [];
  const send = (r) => writes.push(...decide(r));
  for (const kind of ['sync', 'feature']) send({ ...round, target: 'develop', kind });
  assert.equal(writes.length, 0);
  for (const update of [
    { main: later },
    { head: later },
    { develop: later },
    { approval: { ...round.approval, destinations: ['a@1'] } },
    { evidence: { ...round.evidence, checks: { ...checks, [gates[0]]: 'skipped' } } },
    { targets: [] },
    { targets: [pending('a@1'), pending('a@1')] },
    { targets: [pending('a@1'), { ...pending('b@2'), attempted: null }] },
  ])
    assert.throws(() => send({ ...round, ...update }));
  assert.equal(writes.length, 0);
  send({ ...round, currentDevelop: later });
  assert.equal(writes.pop().develop, develop);
  const merged = {
    ...round,
    accepted,
    ci: { sha: accepted, ref: 'main', event: 'push', checks, mergeHead: head, mergeBase: main },
  };
  const skipped = { id: 'a@1', state: 'skip', reason: 'unchanged' };
  assert.equal(decide({ ...merged, targets: [skipped, pending('b@2')] }).length, 1);
  for (const extra of [
    { attempted: true },
    { reconciled: false },
    { provenance: later },
    { registryConfirmed: false },
    { unknown: null },
  ]) {
    for (const phase of [round, merged])
      assert.throws(() => send({ ...phase, targets: [{ ...skipped, ...extra }, pending('b@2')] }));
  }
  for (const ci of [merged.ci, {}, null]) assert.throws(() => send({ ...round, ci }));
  const verified = {
    id: 'a@1',
    provenance: accepted,
    reconciled: true,
    state: 'verified',
    attempted: true,
    registryConfirmed: true,
  };
  for (const row of [
    { ...verified, provenance: later },
    { ...verified, state: 'absent', attempted: false },
    { ...verified, state: 'metadata-only', reconciled: false },
    { ...verified, state: 'unknown' },
    { ...pending('a@1'), attempted: true },
  ])
    assert.throws(() => send({ ...merged, targets: [row, pending('b@2')] }));
  send({ ...merged, targets: [verified, pending('b@2')] });
  assert.equal(writes.length, 1);
  assert.equal(writes.pop().id, 'b@2');
  send({ ...merged, targets: [verified, { ...verified, id: 'b@2', state: 'metadata-only' }] });
  assert.equal(writes.pop().step, 'finalize only');
  const bot = { ...round, head: later, approval: { ...round.approval, head: later } };
  assert.throws(() => send(bot));
  send({ ...bot, evidence: { ...round.evidence, head: later } });
  assert.equal(writes.pop().head, later);
});
