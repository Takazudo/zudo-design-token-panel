import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  ProbeStageError,
  assertConsumerRuntime,
  assertExactRuntime,
  assertPnpmPin,
  buildDriftIssueBody,
  classifyProbeStage,
  nodeSpecForRange,
  selectConsumerNodeSpec,
  verifyGeneratedManifest,
  writeConsumerManifest,
} from './consumer-manifest-toolchain.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const toolchain = join(repoRoot, 'scripts/consumer-manifest-toolchain.mjs');
const vendor = join(repoRoot, 'scripts/vendor-consumer-manifest.mjs');

test('upstream range policy pins an unbounded floor and passes a bounded range through', () => {
  assert.equal(nodeSpecForRange('>=24'), '24');
  assert.equal(nodeSpecForRange('>24'), '25');
  assert.equal(nodeSpecForRange('>=24 <25'), '>=24 <25');
  assert.equal(nodeSpecForRange('>=26.15.0'), '>=26.15.0 <27');
  assert.equal(nodeSpecForRange('>=24.0.0'), '24');
  assert.equal(nodeSpecForRange(''), '22');
  assert.equal(nodeSpecForRange(undefined), '22');
});

test('consumer Node selection keeps >=24 on its major and >=24 <25 bounded', () => {
  assert.equal(selectConsumerNodeSpec('>=24', '>=24'), '24');
  assert.equal(selectConsumerNodeSpec('>=24', ''), '24');
  assert.equal(selectConsumerNodeSpec('', ''), '22');
  assert.equal(selectConsumerNodeSpec('>=24 <25', '>=24 <25'), '>=24 <25');
  assert.equal(selectConsumerNodeSpec('>=24 <25', '>=24'), '>=24 <25');
  assert.equal(selectConsumerNodeSpec('>=24', '>=26'), '26');
  assert.equal(selectConsumerNodeSpec('>=26.15.0', '>=26.15.0'), '>=26.15.0 <27');
  assert.equal(selectConsumerNodeSpec('>=24', '>=26.15.0'), '>=26.15 <27');
  assert.throws(
    () => selectConsumerNodeSpec('>=26', '>=24 <25'),
    (error) => error instanceof ProbeStageError && error.stage === 'setup',
  );
});

test('a consumer runtime must satisfy the selected range, including a disjoint bound', () => {
  assert.doesNotThrow(() => assertConsumerRuntime('v24.23.0', '24', ['>=24', '>=24']));
  assert.doesNotThrow(() => assertConsumerRuntime('v24.23.0', '>=24 <25', ['>=24 <25']));
  assert.doesNotThrow(() => assertConsumerRuntime('v26.15.0', '>=26.15.0 <27', ['>=26.15.0']));
  assert.throws(
    () => assertConsumerRuntime('v26.13.1', '>=26.15.0 <27', ['>=26.15.0']),
    ProbeStageError,
  );
  assert.throws(
    () => assertConsumerRuntime('v26.15.0', '>=24 <25', ['>=24 <25']),
    (error) =>
      error instanceof ProbeStageError &&
      error.stage === 'setup' &&
      /26\.15\.0/.test(error.message),
  );
  assert.throws(
    () => assertExactRuntime('v24.23.0', '26.15.0'),
    (error) => error.stage === 'setup',
  );
  assert.doesNotThrow(() => assertExactRuntime('v26.15.0', '26.15.0'));
});

test('failed steps are diagnosed as setup, extraction, or browser assertion', () => {
  assert.equal(classifyProbeStage({}), 'setup');
  assert.equal(classifyProbeStage({ RESOLVE: 'failure' }), 'setup');
  assert.equal(classifyProbeStage({ RESOLVE: 'success', CONSUMER_INSTALL: 'failure' }), 'setup');
  assert.equal(
    classifyProbeStage({ RESOLVE: 'success', EXTRACT: 'failure', BROWSER: 'skipped' }),
    'extraction',
  );
  assert.equal(
    classifyProbeStage({ EXTRACT: 'success', VERIFY_MANIFEST: 'failure' }),
    'extraction',
  );
  assert.equal(
    classifyProbeStage({
      RESOLVE: 'success',
      EXTRACT: 'success',
      VERIFY_MANIFEST: 'success',
      WORKSPACE_INSTALL: 'failure',
      BROWSER: 'skipped',
    }),
    'setup',
  );
  assert.equal(
    classifyProbeStage({
      RESOLVE: 'success',
      EXTRACT: 'success',
      VERIFY_MANIFEST: 'success',
      WORKSPACE_INSTALL: 'success',
      BROWSER: 'failure',
    }),
    'browser assertion',
  );
});

test('the drift report names the stage, packages, runtimes, commit, and run', () => {
  const body = buildDriftIssueBody({
    stage: 'browser assertion',
    runUrl: 'https://github.com/Takazudo/zudo-design-token-panel/actions/runs/1',
    commit: 'abc123',
    zudoDocVersion: '15.0.3',
    zudoDocRange: '>=24',
    historyVersion: '15.0.3',
    historySource: 'matching',
    historyRange: '>=24',
    nodeRange: '24',
    consumerNode: 'v24.23.0',
    workspacePin: '26.15.0',
    workspaceNode: 'v26.15.0',
  });
  assert.match(body, /<!-- consumer-drift:zudo-doc-manifest -->/);
  assert.match(body, /Failing stage: `browser assertion`/);
  assert.match(body, /abc123/);
  assert.match(body, /actions\/runs\/1/);
  assert.match(body, /@takazudo\/zudo-doc: `15\.0\.3` engines\.node `>=24`/);
  assert.match(body, /history-server: `15\.0\.3` \(matching\)/);
  assert.match(body, /Consumer Node: range `24`, runtime `v24\.23\.0`/);
  assert.match(body, /Workspace Node: pin `26\.15\.0`, runtime `v26\.15\.0`/);
  assert.match(buildDriftIssueBody({ stage: 'setup' }), /Failing stage: `setup`/);
  assert.match(buildDriftIssueBody({ stage: 'extraction' }), /Failing stage: `extraction`/);
});

function fakeNpm(mode) {
  const dir = mkdtempSync(join(tmpdir(), 'zdtp-fake-npm-'));
  const calls = join(dir, 'calls.log');
  const script = `#!/usr/bin/env node
import { appendFileSync } from 'node:fs';
const args = process.argv.slice(2);
const spec = args[1] ?? '';
const field = args[2] ?? '';
appendFileSync(${JSON.stringify(calls)}, spec + ' ' + field + '\\n');
const mode = ${JSON.stringify(mode)};
function emit(value) {
  process.stdout.write(JSON.stringify(value));
}
function missing() {
  process.stderr.write('npm error code E404\\nNo match found for version\\n');
  process.exit(1);
}
if (mode === 'network') {
  process.stderr.write('npm error code ENOTFOUND\\nnpm error network request failed\\n');
  process.exit(1);
}
if (spec === '@takazudo/zudo-doc@latest' && field === 'version') emit(mode === 'bounded' ? '15.0.3' : '15.0.3');
else if (spec === '@takazudo/zudo-doc@15.0.3' && field === 'engines.node') emit(mode === 'bounded' ? '>=24 <25' : '>=24');
else if (spec === '@takazudo/zudo-doc@15.0.3' && field === 'peerDependencies') emit({ zod: '^4.3.6' });
else if (spec === '@takazudo/zudo-doc-history-server@15.0.3' && field === 'version') {
  if (mode === 'fallback') missing();
  emit('15.0.3');
} else if (spec === '@takazudo/zudo-doc-history-server@latest' && field === 'version') emit('14.2.0');
else if (spec === '@takazudo/zudo-doc-history-server@14.2.0' && field === 'engines.node') emit('>=24 <25');
else if (spec === '@takazudo/zudo-doc-history-server@15.0.3' && field === 'engines.node') {
  emit(mode === 'bounded' ? '>=24 <25' : '>=24');
} else {
  process.stderr.write('unexpected npm view ' + spec + ' ' + field + '\\n');
  process.exit(1);
}
`;
  const bin = join(dir, 'npm');
  writeFileSync(bin, script);
  chmodSync(bin, 0o755);
  return { dir, calls };
}

function runToolchain(args, npmDir) {
  return spawnSync(process.execPath, [toolchain, ...args], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${npmDir}:${process.env.PATH}` },
  });
}

test('a registry or network error is a setup failure and does not fall back', () => {
  const npm = fakeNpm('network');
  const result = runToolchain(['resolve'], npm.dir);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /setup:/);
  assert.match(result.stderr, /ENOTFOUND/);
  assert.doesNotMatch(result.stdout, /history-source=/);
  assert.equal(readFileSync(npm.calls, 'utf8').trim().split('\n').length, 1);
});

test('the matching history-server is preferred, and an unpublished match resolves latest once', () => {
  const matching = runToolchain(['resolve'], fakeNpm('matching').dir);
  assert.equal(matching.status, 0, matching.stderr);
  assert.match(matching.stdout, /zudo-doc-version=15\.0\.3/);
  assert.match(matching.stdout, /zudo-doc-range=>=24/);
  assert.match(matching.stdout, /history-version=15\.0\.3/);
  assert.match(matching.stdout, /history-source=matching/);
  assert.match(matching.stdout, /node-range=24/);
  assert.match(matching.stderr, /Resolved consumer Node range: 24/);

  const fallbackNpm = fakeNpm('fallback');
  const fallback = runToolchain(['resolve'], fallbackNpm.dir);
  assert.equal(fallback.status, 0, fallback.stderr);
  assert.match(fallback.stdout, /history-version=14\.2\.0/);
  assert.match(fallback.stdout, /history-source=latest-fallback/);
  assert.match(fallback.stdout, /history-range=>=24 <25/);
  assert.match(fallback.stdout, /node-range=>=24 <25/);
  const calls = readFileSync(fallbackNpm.calls, 'utf8');
  assert.equal(calls.split('@takazudo/zudo-doc-history-server@latest').length - 1, 1);
});

test('a bounded >=24 <25 range stays intact for both packages', () => {
  const result = runToolchain(['resolve'], fakeNpm('bounded').dir);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /zudo-doc-range=>=24 <25/);
  assert.match(result.stdout, /history-range=>=24 <25/);
  assert.match(result.stdout, /node-range=>=24 <25/);
});

test('render-issue prints the report and does not contact GitHub', () => {
  const result = spawnSync(process.execPath, [toolchain, 'render-issue'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      DRIFT_MARKER: '<!-- consumer-drift:zudo-doc-manifest -->',
      PROBE_STAGE: 'setup',
      PROBE_RUN_URL: 'https://github.com/Takazudo/zudo-design-token-panel/actions/runs/9',
      PROBE_COMMIT: 'da7c2f4',
      ZUDO_DOC_VERSION: '15.0.3',
      ZUDO_DOC_RANGE: '>=24 <25',
      HISTORY_VERSION: '14.2.0',
      HISTORY_SOURCE: 'latest-fallback',
      HISTORY_RANGE: '>=24 <25',
      NODE_RANGE: '>=24 <25',
      CONSUMER_NODE: 'v24.23.0',
      WORKSPACE_PIN: '26.15.0',
      WORKSPACE_NODE: 'v26.15.0',
    },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Failing stage: `setup`/);
  assert.match(result.stdout, /latest-fallback/);
  assert.match(result.stdout, /da7c2f4/);
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, /api\.github\.com/);
});

test('classify reads step outcomes without contacting GitHub', () => {
  const result = spawnSync(process.execPath, [toolchain, 'classify'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      OUTCOME_RESOLVE: 'success',
      OUTCOME_EXTRACT: 'failure',
      OUTCOME_BROWSER: 'skipped',
    },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'stage=extraction');
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, /api\.github\.com/);
});

function fixtureConsumer(version) {
  const root = mkdtempSync(join(tmpdir(), 'zdtp-manifest-consumer-'));
  const packageDir = join(root, 'node_modules/@takazudo/zudo-doc');
  mkdirSync(join(packageDir, 'dist/design-token-panel-config'), { recursive: true });
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'consumer', private: true }));
  writeFileSync(
    join(packageDir, 'package.json'),
    JSON.stringify({
      name: '@takazudo/zudo-doc',
      version,
      type: 'module',
      exports: { './design-token-panel-config': './dist/design-token-panel-config/index.js' },
    }),
  );
  writeFileSync(
    join(packageDir, 'dist/design-token-panel-config/index.js'),
    `
export function buildDesignTokenPanelConfig(mode) {
  return { mode, storagePrefix: 'probe' };
}
`,
  );
  return root;
}

test('the vendor script still generates light and dark configs from an isolated source', () => {
  const root = fixtureConsumer('15.0.3');
  const output = join(root, 'manifest.generated.ts');
  const result = spawnSync(
    process.execPath,
    [
      vendor,
      `--source=${root}`,
      '--expect-version=15.0.3',
      '--stamp=run-1168',
      `--output=${output}`,
    ],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.stdout.includes(`Loader Node runtime: ${process.version}`));
  const text = readFileSync(output, 'utf8');
  assert.match(text, /ZUDO_DOC_SOURCE_VERSION = "15\.0\.3"/);
  assert.match(text, /probe-stamp: run-1168/);
  assert.match(text, /"light":/);
  assert.match(text, /"dark":/);
  assert.doesNotThrow(() => verifyGeneratedManifest(output, '15.0.3', 'run-1168'));
});

test('a version mismatch does not replace an existing manifest', () => {
  const root = fixtureConsumer('15.0.3');
  const output = join(root, 'manifest.generated.ts');
  writeFileSync(output, 'stale fixture');
  const result = spawnSync(
    process.execPath,
    [vendor, `--source=${root}`, '--expect-version=9.9.9', `--output=${output}`],
    { encoding: 'utf8' },
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /extraction:/);
  assert.equal(readFileSync(output, 'utf8'), 'stale fixture');
});

test('verify-manifest rejects a stale committed fixture that merely has the right version', () => {
  const dir = mkdtempSync(join(tmpdir(), 'zdtp-stale-manifest-'));
  const file = join(dir, 'manifest.generated.ts');
  writeFileSync(
    file,
    `export const ZUDO_DOC_SOURCE_VERSION = "15.0.3";
export const zudoDocConfigs = {
  "light": {},
  "dark": {}
};
`,
  );
  assert.throws(
    () => verifyGeneratedManifest(file, '15.0.3', 'this-run'),
    (error) =>
      error instanceof ProbeStageError &&
      error.stage === 'extraction' &&
      /stale/.test(error.message),
  );
});

test('no-argument parsing rejects flags the local vendor path does not understand', () => {
  const result = spawnSync(process.execPath, [vendor, '--not-a-flag'], { encoding: 'utf8' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /extraction: unrecognized argument/);
});

test('the pnpm pin check rejects a different pnpm', () => {
  assert.doesNotThrow(() => assertPnpmPin('12.29.0', 'pnpm@12.29.0'));
  assert.throws(
    () => assertPnpmPin('9.0.0', 'pnpm@12.29.0'),
    (error) => error instanceof ProbeStageError && error.stage === 'setup',
  );
});

test('the temporary consumer manifest records the exact resolved versions', () => {
  const dir = mkdtempSync(join(tmpdir(), 'zdtp-consumer-manifest-'));
  writeConsumerManifest(dir, '15.0.3', '14.2.0');
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  assert.equal(manifest.dependencies['@takazudo/zudo-doc'], '15.0.3');
  assert.equal(manifest.dependencies['@takazudo/zudo-doc-history-server'], '14.2.0');
  assert.throws(() => writeConsumerManifest(dir, '15.0.3;rm', '14.2.0'));
});
