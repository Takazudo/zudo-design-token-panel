/**
 * Resolve and check the Node toolchain for the weekly zudo-doc manifest probe.
 *
 * The published packages declare their own engines.node range. The workspace
 * pins a different Node. This module keeps those choices apart: it resolves
 * the published versions once, picks a consumer Node with the existing
 * upstream range policy, and classifies a failed probe as setup, extraction,
 * or a browser assertion.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const VERSION_TOKEN = /^[0-9A-Za-z][0-9A-Za-z.+-]*$/;
const COMPARATOR = /^(>=|<=|>|<|=)?v?(\d+(?:\.\d+){0,2})$/;

export class ProbeStageError extends Error {
  constructor(stage, message) {
    super(message);
    this.name = 'ProbeStageError';
    this.stage = stage;
  }
}

export const PROBE_STEPS = [
  ['PNPM_PIN', 'setup'],
  ['RESOLVE', 'setup'],
  ['CONSUMER_NODE', 'setup'],
  ['CONSUMER_RUNTIME', 'setup'],
  ['CONSUMER_INSTALL', 'setup'],
  ['EXTRACT', 'extraction'],
  ['VERIFY_MANIFEST', 'extraction'],
  ['WORKSPACE_NODE', 'setup'],
  ['WORKSPACE_RUNTIME', 'setup'],
  ['WORKSPACE_INSTALL', 'setup'],
  ['CHROMIUM', 'setup'],
  ['BROWSER', 'browser assertion'],
];

export function isMissingRange(range) {
  const text = range == null ? '' : String(range).trim();
  return text === '' || text === 'undefined' || text === '<none>';
}

/**
 * Upstream range policy, preserved from the manifest job:
 * a missing range stays on 22, an unbounded `>=N` or `>N` pins the lowest
 * admitted major, and any bounded or alternative range is passed through.
 * A floor inside a major (`>=26.15.0`) keeps its minor and patch, because
 * setup-node resolves a bare major to the runner's cached release, which can
 * be older than the floor.
 */
export function nodeSpecForRange(range) {
  if (isMissingRange(range)) return '22';
  const text = String(range).trim();
  const match = text.match(/^(>=?)\s*v?([0-9]+(?:\.[0-9]+){0,2})/);
  if (!text.includes('<') && !text.includes('||') && match) {
    const floor = parseVersion(match[2]);
    let major = floor[0];
    if (match[1] === '>=' && (floor[1] > 0 || floor[2] > 0)) {
      return `>=${match[2]} <${major + 1}`;
    }
    if (match[1] === '>') major += 1;
    return String(major);
  }
  return text;
}

function parseVersion(raw) {
  const match = String(raw)
    .trim()
    .replace(/^v/, '')
    .match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?$/);
  if (!match) return null;
  return [
    Number(match[1]),
    match[2] === undefined ? 0 : Number(match[2]),
    match[3] === undefined ? 0 : Number(match[3]),
  ];
}

function compareVersions(left, right) {
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index] < right[index] ? -1 : 1;
  }
  return 0;
}

function formatVersion(version) {
  if (version[1] === 0 && version[2] === 0) return String(version[0]);
  if (version[2] === 0) return `${version[0]}.${version[1]}`;
  return `${version[0]}.${version[1]}.${version[2]}`;
}

function rangeToInterval(range) {
  const text = String(range).trim();
  if (text.includes('||')) return null;
  let lower = [0, 0, 0];
  let lowerInclusive = true;
  let upper = [Number.MAX_SAFE_INTEGER, 0, 0];
  let upperInclusive = true;
  for (const part of text.split(/\s+/).filter(Boolean)) {
    const match = part.match(COMPARATOR);
    if (!match) return null;
    const operator = match[1] || '=';
    const bound = parseVersion(match[2]);
    if (!bound) return null;
    if (operator === '=') {
      lower = bound;
      lowerInclusive = true;
      upper = bound;
      upperInclusive = true;
    } else if (operator === '>=' || operator === '>') {
      const raises =
        compareVersions(bound, lower) > 0 ||
        (compareVersions(bound, lower) === 0 && operator === '>' && lowerInclusive);
      if (raises) {
        lower = bound;
        lowerInclusive = operator === '>=';
      }
    } else if (operator === '<=' || operator === '<') {
      const lowers =
        compareVersions(bound, upper) < 0 ||
        (compareVersions(bound, upper) === 0 && operator === '<' && upperInclusive);
      if (lowers) {
        upper = bound;
        upperInclusive = operator === '<=';
      }
    }
  }
  if (compareVersions(lower, upper) > 0) return 'empty';
  if (compareVersions(lower, upper) === 0 && (!lowerInclusive || !upperInclusive)) return 'empty';
  return { lower, lowerInclusive, upper, upperInclusive };
}

function intervalIsEmpty(interval) {
  return interval === 'empty';
}

function intervalsOverlap(left, right) {
  if (!left || !right || intervalIsEmpty(left) || intervalIsEmpty(right)) return false;
  const leftAfterRight =
    compareVersions(left.lower, right.upper) > 0 ||
    (compareVersions(left.lower, right.upper) === 0 &&
      (!left.lowerInclusive || !right.upperInclusive));
  const rightAfterLeft =
    compareVersions(right.lower, left.upper) > 0 ||
    (compareVersions(right.lower, left.upper) === 0 &&
      (!right.lowerInclusive || !left.upperInclusive));
  return !leftAfterRight && !rightAfterLeft;
}

function intersectIntervals(left, right) {
  if (!left || !right || intervalIsEmpty(left) || intervalIsEmpty(right)) return 'empty';
  let lower = left.lower;
  let lowerInclusive = left.lowerInclusive;
  if (
    compareVersions(right.lower, lower) > 0 ||
    (compareVersions(right.lower, lower) === 0 && !right.lowerInclusive)
  ) {
    lower = right.lower;
    lowerInclusive = right.lowerInclusive;
  }
  let upper = left.upper;
  let upperInclusive = left.upperInclusive;
  if (
    compareVersions(right.upper, upper) < 0 ||
    (compareVersions(right.upper, upper) === 0 && !right.upperInclusive)
  ) {
    upper = right.upper;
    upperInclusive = right.upperInclusive;
  }
  if (compareVersions(lower, upper) > 0) return 'empty';
  if (compareVersions(lower, upper) === 0 && (!lowerInclusive || !upperInclusive)) return 'empty';
  return { lower, lowerInclusive, upper, upperInclusive };
}

function emitInterval(interval) {
  if (!interval || intervalIsEmpty(interval)) return null;
  const parts = [];
  const lowerIsOpen = compareVersions(interval.lower, [0, 0, 0]) === 0 && interval.lowerInclusive;
  const upperIsOpen = interval.upper[0] === Number.MAX_SAFE_INTEGER;
  if (!lowerIsOpen) {
    parts.push(`${interval.lowerInclusive ? '>=' : '>'}${formatVersion(interval.lower)}`);
  }
  if (!upperIsOpen) {
    parts.push(`${interval.upperInclusive ? '<=' : '<'}${formatVersion(interval.upper)}`);
  }
  return parts.join(' ');
}

function incompatibleRanges(zudoRange, historyRange) {
  return new ProbeStageError(
    'setup',
    `setup: no Node version satisfies @takazudo/zudo-doc engines.node (${displayRange(zudoRange)}) and history-server engines.node (${displayRange(historyRange)})`,
  );
}

export function selectConsumerNodeSpec(zudoRange, historyRange) {
  const zudoMissing = isMissingRange(zudoRange);
  const historyMissing = isMissingRange(historyRange);
  if (zudoMissing && historyMissing) return '22';
  if (historyMissing) return nodeSpecForRange(zudoRange);
  if (zudoMissing) return nodeSpecForRange(historyRange);

  const left = nodeSpecForRange(zudoRange);
  const right = nodeSpecForRange(historyRange);
  if (left === right) return left;

  const leftInterval = rangeToInterval(zudoRange);
  const rightInterval = rangeToInterval(historyRange);
  if (!leftInterval || !rightInterval) {
    throw new ProbeStageError(
      'setup',
      `setup: cannot combine engines.node ranges ${displayRange(zudoRange)} and ${displayRange(historyRange)}`,
    );
  }
  const intersection = intersectIntervals(leftInterval, rightInterval);
  if (intervalIsEmpty(intersection)) throw incompatibleRanges(zudoRange, historyRange);
  const emitted = emitInterval(intersection);
  if (!emitted) throw incompatibleRanges(zudoRange, historyRange);
  return nodeSpecForRange(emitted);
}

export function versionSatisfiesRange(version, range) {
  const parsed = parseVersion(version);
  if (!parsed || isMissingRange(range)) return false;
  const text = String(range).trim();
  if (text.includes('||')) {
    return text.split('||').some((part) => versionSatisfiesRange(version, part.trim()));
  }
  const parts = text.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return false;
  return parts.every((part) => {
    const match = part.match(COMPARATOR);
    if (!match) return false;
    const operator = match[1] || '=';
    const bound = parseVersion(match[2]);
    if (!bound) return false;
    const order = compareVersions(parsed, bound);
    if (operator === '=') return order === 0;
    if (operator === '>=') return order >= 0;
    if (operator === '<=') return order <= 0;
    if (operator === '>') return order > 0;
    if (operator === '<') return order < 0;
    return false;
  });
}

export function runtimeSatisfiesSpec(version, spec) {
  if (/^\d+$/.test(String(spec).trim())) {
    const parsed = parseVersion(version);
    return parsed !== null && parsed[0] === Number(spec);
  }
  return versionSatisfiesRange(version, spec);
}

export function assertConsumerRuntime(version, spec, ranges) {
  if (!runtimeSatisfiesSpec(version, spec)) {
    throw new ProbeStageError(
      'setup',
      `setup: consumer Node ${version} does not satisfy the resolved range ${spec}`,
    );
  }
  for (const range of ranges) {
    if (isMissingRange(range)) continue;
    if (!versionSatisfiesRange(version, range)) {
      throw new ProbeStageError(
        'setup',
        `setup: consumer Node ${version} does not satisfy declared engines.node ${range}`,
      );
    }
  }
}

export function assertExactRuntime(version, pin) {
  const actual = String(version).replace(/^v/, '');
  if (actual !== pin) {
    throw new ProbeStageError(
      'setup',
      `setup: workspace Node ${version} does not match the pinned engines.node ${pin}`,
    );
  }
}

export function classifyProbeStage(outcomes) {
  for (const [key, stage] of PROBE_STEPS) {
    if (outcomes[key] === 'failure') return stage;
  }
  return 'setup';
}

export function displayRange(range) {
  return isMissingRange(range) ? '<none>' : String(range).trim();
}

export function buildDriftIssueBody(input) {
  const marker = input.marker || '<!-- consumer-drift:zudo-doc-manifest -->';
  const stage = input.stage || 'setup';
  const show = (value) => (value == null || value === '' ? 'unresolved' : String(value));
  return `${marker}
## Latest zudo-doc manifest drift

The weekly consumer-manifest contract check failed during **${stage}**.

- Run: ${show(input.runUrl)}
- Commit: \`${show(input.commit)}\`
- Failing stage: \`${stage}\`
- @takazudo/zudo-doc: \`${show(input.zudoDocVersion)}\` engines.node \`${show(input.zudoDocRange)}\`
- @takazudo/zudo-doc-history-server: \`${show(input.historyVersion)}\` (${show(input.historySource)}) engines.node \`${show(input.historyRange)}\`
- Consumer Node: range \`${show(input.nodeRange)}\`, runtime \`${show(input.consumerNode)}\`
- Workspace Node: pin \`${show(input.workspacePin)}\`, runtime \`${show(input.workspaceNode)}\`

Setup covers registry resolution, toolchain selection, and dependency installation. Extraction covers generating the light and dark configs from the isolated consumer. Browser assertion is the focused Chromium contract.

A setup or extraction failure is not manifest drift. This issue is deduplicated by the marker above and will be updated by the next failed run.
`;
}

function npmView(spec, field) {
  const args = ['view', spec];
  if (field) args.push(field);
  args.push('--json');
  const result = spawnSync('npm', args, { encoding: 'utf8' });
  if (result.error) {
    throw new ProbeStageError('setup', `setup: failed to start npm (${result.error.message})`);
  }
  const stderr = result.stderr ?? '';
  const stdout = (result.stdout ?? '').trim();
  if ((result.status ?? 1) !== 0) {
    if (/\bcode E404\b/.test(stderr)) return { unpublished: true };
    const detail = (stderr || stdout || `npm exited ${result.status}`).trim();
    throw new ProbeStageError(
      'setup',
      `setup: registry or network error resolving ${spec}${field ? ` ${field}` : ''}: ${detail}`,
    );
  }
  if (!stdout) return { value: undefined };
  try {
    return { value: JSON.parse(stdout) };
  } catch {
    throw new ProbeStageError('setup', `setup: npm view ${spec} returned data that was not JSON`);
  }
}

function asVersion(value, label) {
  if (typeof value !== 'string' || !VERSION_TOKEN.test(value)) {
    throw new ProbeStageError(
      'setup',
      `setup: ${label} did not resolve to one version (got ${JSON.stringify(value)})`,
    );
  }
  return value;
}

function asRange(value, label) {
  if (value == null || value === '') return '';
  if (typeof value !== 'string') {
    throw new ProbeStageError(
      'setup',
      `setup: ${label} engines.node was not a string (got ${JSON.stringify(value)})`,
    );
  }
  return value.trim();
}

export function resolvePublishedToolchain() {
  const latest = npmView('@takazudo/zudo-doc@latest', 'version');
  if (latest.unpublished) {
    throw new ProbeStageError(
      'setup',
      'setup: the latest @takazudo/zudo-doc could not be read from the registry',
    );
  }
  const zudoDocVersion = asVersion(latest.value, '@takazudo/zudo-doc@latest');
  const zudoEngines = npmView(`@takazudo/zudo-doc@${zudoDocVersion}`, 'engines.node');
  if (zudoEngines.unpublished) {
    throw new ProbeStageError(
      'setup',
      `setup: @takazudo/zudo-doc@${zudoDocVersion} disappeared from the registry`,
    );
  }
  const zudoDocRange = asRange(zudoEngines.value, `@takazudo/zudo-doc@${zudoDocVersion}`);
  const peers = npmView(`@takazudo/zudo-doc@${zudoDocVersion}`, 'peerDependencies');
  if (peers.unpublished) {
    throw new ProbeStageError(
      'setup',
      `setup: @takazudo/zudo-doc@${zudoDocVersion} disappeared from the registry`,
    );
  }

  const matching = npmView(`@takazudo/zudo-doc-history-server@${zudoDocVersion}`, 'version');
  let historyVersion;
  let historySource;
  if (matching.unpublished) {
    const fallback = npmView('@takazudo/zudo-doc-history-server@latest', 'version');
    if (fallback.unpublished) {
      throw new ProbeStageError(
        'setup',
        `setup: history-server@${zudoDocVersion} is unpublished and the latest fallback could not be read from the registry`,
      );
    }
    historyVersion = asVersion(fallback.value, '@takazudo/zudo-doc-history-server@latest');
    historySource = 'latest-fallback';
  } else {
    historyVersion = asVersion(
      matching.value,
      `@takazudo/zudo-doc-history-server@${zudoDocVersion}`,
    );
    historySource = 'matching';
  }
  const historyEngines = npmView(
    `@takazudo/zudo-doc-history-server@${historyVersion}`,
    'engines.node',
  );
  if (historyEngines.unpublished) {
    throw new ProbeStageError(
      'setup',
      `setup: @takazudo/zudo-doc-history-server@${historyVersion} disappeared from the registry`,
    );
  }
  const historyRange = asRange(
    historyEngines.value,
    `@takazudo/zudo-doc-history-server@${historyVersion}`,
  );
  const nodeRange = selectConsumerNodeSpec(zudoDocRange, historyRange);

  return {
    zudoDocVersion,
    zudoDocRange,
    historyVersion,
    historyRange,
    historySource,
    nodeRange,
    peerDependencies: peers.value ?? null,
  };
}

export function toolchainOutput(resolved) {
  return [
    `zudo-doc-version=${resolved.zudoDocVersion}`,
    `zudo-doc-range=${displayRange(resolved.zudoDocRange)}`,
    `history-version=${resolved.historyVersion}`,
    `history-range=${displayRange(resolved.historyRange)}`,
    `history-source=${resolved.historySource}`,
    `node-range=${resolved.nodeRange}`,
  ].join('\n');
}

export function logResolvedToolchain(resolved) {
  console.error(
    `zudo-doc ${resolved.zudoDocVersion} engines.node: ${displayRange(resolved.zudoDocRange)}`,
  );
  console.error(
    `history-server ${resolved.historyVersion} (${resolved.historySource}) engines.node: ${displayRange(resolved.historyRange)}`,
  );
  console.error(`Resolved consumer Node range: ${resolved.nodeRange}`);
  console.error(`zudo-doc ${resolved.zudoDocVersion} peerDependencies:`);
  console.error(JSON.stringify(resolved.peerDependencies ?? null, null, 2));
}

export function readWorkspacePins(packageJsonPath) {
  const manifest = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
  const nodePin = manifest.engines?.node;
  const packageManager = manifest.packageManager;
  if (typeof nodePin !== 'string' || nodePin.trim() === '') {
    throw new ProbeStageError('setup', 'setup: the workspace package.json has no engines.node pin');
  }
  if (typeof packageManager !== 'string' || !packageManager.startsWith('pnpm@')) {
    throw new ProbeStageError(
      'setup',
      'setup: the workspace package.json has no pnpm packageManager pin',
    );
  }
  return { nodePin: nodePin.trim(), packageManager };
}

export function assertPnpmPin(actualVersion, packageManager) {
  const expected = packageManager.slice('pnpm@'.length);
  if (actualVersion !== expected) {
    throw new ProbeStageError(
      'setup',
      `setup: pnpm ${actualVersion} does not match the pinned packageManager ${packageManager}`,
    );
  }
}

export function writeConsumerManifest(dir, zudoDocVersion, historyVersion) {
  const zudo = asVersion(zudoDocVersion, '@takazudo/zudo-doc');
  const history = asVersion(historyVersion, '@takazudo/zudo-doc-history-server');
  const manifest = {
    name: 'zudo-doc-manifest-consumer',
    private: true,
    version: '0.0.0',
    dependencies: {
      '@takazudo/zudo-doc': zudo,
      '@takazudo/zudo-doc-history-server': history,
    },
  };
  writeFileSync(resolve(dir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
}

export function assertInstalledConsumer(consumerDir, zudoDocVersion, historyVersion) {
  const root = resolve(consumerDir);
  const consumerManifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
  const declared = consumerManifest.dependencies ?? {};
  if (
    declared['@takazudo/zudo-doc'] !== zudoDocVersion ||
    declared['@takazudo/zudo-doc-history-server'] !== historyVersion
  ) {
    throw new ProbeStageError(
      'setup',
      'setup: the temporary consumer does not pin the resolved versions',
    );
  }
  for (const [name, version] of [
    ['@takazudo/zudo-doc', zudoDocVersion],
    ['@takazudo/zudo-doc-history-server', historyVersion],
  ]) {
    const installedPath = resolve(root, 'node_modules', name, 'package.json');
    let installed;
    try {
      installed = JSON.parse(readFileSync(installedPath, 'utf8'));
    } catch {
      throw new ProbeStageError(
        'setup',
        `setup: ${name}@${version} was not installed in the temporary consumer`,
      );
    }
    if (installed.version !== version) {
      throw new ProbeStageError(
        'setup',
        `setup: installed ${name}@${installed.version} does not match the resolved ${version}`,
      );
    }
    const realInstalled = realpathSync(installedPath);
    const realRoot = realpathSync(root);
    if (!realInstalled.startsWith(`${realRoot}/`)) {
      throw new ProbeStageError('setup', `setup: ${name} resolved outside the temporary consumer`);
    }
  }
}

export function verifyGeneratedManifest(file, expectVersion, stamp) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    throw new ProbeStageError('extraction', `extraction: this run did not produce ${file}`);
  }
  const versionLine = `export const ZUDO_DOC_SOURCE_VERSION = ${JSON.stringify(expectVersion)};`;
  const stampLine = `// probe-stamp: ${stamp}`;
  if (!text.includes(versionLine)) {
    throw new ProbeStageError(
      'extraction',
      `extraction: ${file} source version does not match the resolved release ${expectVersion}`,
    );
  }
  if (!text.includes(stampLine)) {
    throw new ProbeStageError(
      'extraction',
      `extraction: ${file} is missing this run's probe stamp, so a stale fixture must not satisfy the probe`,
    );
  }
  if (!text.includes('\n  "light":') || !text.includes('\n  "dark":')) {
    throw new ProbeStageError(
      'extraction',
      `extraction: ${file} is missing the light or dark config`,
    );
  }
}

function flag(name) {
  const prefix = `--${name}=`;
  const found = process.argv.find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : undefined;
}

function flags(name) {
  const prefix = `--${name}=`;
  return process.argv
    .filter((arg) => arg.startsWith(prefix))
    .map((arg) => arg.slice(prefix.length));
}

function outcomesFromEnv() {
  const outcomes = {};
  for (const [key] of PROBE_STEPS) {
    outcomes[key] = process.env[`OUTCOME_${key}`] ?? '';
  }
  return outcomes;
}

function fail(error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(message);
  process.exit(1);
}

function commandResolve() {
  const resolved = resolvePublishedToolchain();
  logResolvedToolchain(resolved);
  process.stdout.write(`${toolchainOutput(resolved)}\n`);
}

function commandClassify() {
  const stage = classifyProbeStage(outcomesFromEnv());
  process.stdout.write(`stage=${stage}\n`);
}

function commandAssertRuntime() {
  const version = flag('version') || process.version;
  const spec = flag('spec');
  if (!spec) throw new ProbeStageError('setup', 'setup: assert-runtime requires --spec');
  assertConsumerRuntime(version, spec, flags('range'));
  console.error(`Consumer Node runtime ${version} satisfies ${spec}`);
}

function commandAssertExact() {
  const version = flag('version') || process.version;
  const pin = flag('pin');
  if (!pin) throw new ProbeStageError('setup', 'setup: assert-exact requires --pin');
  assertExactRuntime(version, pin);
  console.error(`Workspace Node runtime ${version} matches pin ${pin}`);
}

function commandVerifyManifest() {
  const file = flag('file');
  const expectVersion = flag('expect-version');
  const stamp = flag('stamp');
  if (!file || !expectVersion || !stamp) {
    throw new ProbeStageError(
      'extraction',
      'extraction: verify-manifest requires --file, --expect-version, and --stamp',
    );
  }
  verifyGeneratedManifest(file, expectVersion, stamp);
  console.error(
    `Verified ${file} was produced for @takazudo/zudo-doc@${expectVersion} with stamp ${stamp}`,
  );
}

function commandWriteConsumer() {
  const dir = flag('dir');
  const zudo = flag('zudo-doc');
  const history = flag('history');
  if (!dir || !zudo || !history) {
    throw new ProbeStageError(
      'setup',
      'setup: write-consumer requires --dir, --zudo-doc, and --history',
    );
  }
  writeConsumerManifest(dir, zudo, history);
  console.error(`Wrote temporary consumer manifest in ${dir}`);
}

function commandAssertInstalled() {
  const dir = flag('dir');
  const zudo = flag('zudo-doc');
  const history = flag('history');
  if (!dir || !zudo || !history) {
    throw new ProbeStageError(
      'setup',
      'setup: assert-installed requires --dir, --zudo-doc, and --history',
    );
  }
  assertInstalledConsumer(dir, zudo, history);
  console.error(
    `Temporary consumer installed @takazudo/zudo-doc@${zudo} and history-server@${history}`,
  );
}

function commandAssertPnpm() {
  const version = flag('version');
  const packageManager = flag('package-manager');
  if (!version || !packageManager) {
    throw new ProbeStageError(
      'setup',
      'setup: assert-pnpm requires --version and --package-manager',
    );
  }
  assertPnpmPin(version, packageManager);
  console.error(`pnpm ${version} matches ${packageManager}`);
}

function commandRenderIssue() {
  process.stdout.write(
    buildDriftIssueBody({
      marker: process.env.DRIFT_MARKER,
      stage: process.env.PROBE_STAGE,
      runUrl: process.env.PROBE_RUN_URL,
      commit: process.env.PROBE_COMMIT,
      zudoDocVersion: process.env.ZUDO_DOC_VERSION,
      zudoDocRange: process.env.ZUDO_DOC_RANGE,
      historyVersion: process.env.HISTORY_VERSION,
      historySource: process.env.HISTORY_SOURCE,
      historyRange: process.env.HISTORY_RANGE,
      nodeRange: process.env.NODE_RANGE,
      consumerNode: process.env.CONSUMER_NODE,
      workspacePin: process.env.WORKSPACE_PIN,
      workspaceNode: process.env.WORKSPACE_NODE,
    }),
  );
}

function commandWorkspacePin() {
  const packageJson =
    flag('package-json') || resolve(dirname(fileURLToPath(import.meta.url)), '../package.json');
  const pins = readWorkspacePins(packageJson);
  process.stdout.write(`workspace-node=${pins.nodePin}\npackage-manager=${pins.packageManager}\n`);
}

const COMMANDS = {
  resolve: commandResolve,
  classify: commandClassify,
  'assert-runtime': commandAssertRuntime,
  'assert-exact': commandAssertExact,
  'verify-manifest': commandVerifyManifest,
  'write-consumer': commandWriteConsumer,
  'assert-installed': commandAssertInstalled,
  'assert-pnpm': commandAssertPnpm,
  'render-issue': commandRenderIssue,
  'workspace-pin': commandWorkspacePin,
};

function invokedDirectly() {
  const entry = process.argv[1];
  if (!entry) return false;
  return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
}

if (invokedDirectly()) {
  const command = COMMANDS[process.argv[2]];
  if (!command) {
    console.error(
      `usage: node scripts/consumer-manifest-toolchain.mjs <${Object.keys(COMMANDS).join('|')}>`,
    );
    process.exit(2);
  }
  try {
    command();
  } catch (error) {
    fail(error);
  }
}
