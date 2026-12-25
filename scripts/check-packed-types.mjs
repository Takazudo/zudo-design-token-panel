import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  openSync,
  closeSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const panel = join(root, 'packages/zdtp');
const scratch = mkdtempSync(join(tmpdir(), 'zdtp-types-'));
function run(command, args, cwd = root, allowFailure = false) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (result.error || result.signal || (!allowFailure && result.status !== 0)) {
    throw new Error(
      `${command} ${args.join(' ')} failed\n${result.error ?? ''}${result.stdout}${result.stderr}`,
    );
  }
  return result;
}
const assets = new Set([
  './styles',
  './styles.css',
  './dashboard/styles.css',
  './astro/DesignTokenPanelHost.astro',
]);
function unexpectedProblems(report) {
  assert.ok(report.analysis?.types, 'ATTW must analyze a typed package');
  for (const entrypoint of [
    '.',
    './astro',
    './server',
    './testing',
    './dashboard',
    './dashboard/client',
  ]) {
    assert.ok(report.analysis.entrypoints?.[entrypoint], `ATTW must analyze ${entrypoint}`);
  }
  assert.ok(report.problems && typeof report.problems === 'object');
  return Object.values(report.problems)
    .flat()
    .filter(
      (problem) =>
        !(
          (problem.kind === 'NoResolution' && problem.resolutionKind === 'node10') ||
          (problem.kind === 'CJSResolvesToESM' && problem.resolutionKind === 'node16-cjs') ||
          (assets.has(problem.entrypoint) &&
            ['NoResolution', 'UntypedResolution'].includes(problem.kind))
        ),
    );
}
function analyze(tarball) {
  // ATTW calls process.exit for findings; a file descriptor avoids truncated pipe output.
  const output = join(scratch, 'attw.json');
  const fd = openSync(output, 'w');
  let result;
  try {
    result = spawnSync(
      'pnpm',
      ['exec', 'attw', tarball, '--format', 'json', '--no-definitely-typed'],
      {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', fd, 'pipe'],
      },
    );
  } finally {
    closeSync(fd);
  }
  assert.ok(
    !result.error && !result.signal && (result.status === 0 || result.status === 1),
    `Unexpected ATTW failure: ${result.error ?? result.stderr}`,
  );
  const report = JSON.parse(readFileSync(output, 'utf8'));
  return { report, unexpected: unexpectedProblems(report) };
}
function cssImports(source) {
  // Parse actual import/export syntax, including multiline declarations, not comments.
  const ts = typescript;
  const file = ts.createSourceFile('index.d.ts', source, ts.ScriptTarget.Latest, true);
  return file.statements.filter(
    (node) =>
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      /\.css(?:[?#]|$)/i.test(node.moduleSpecifier.text),
  );
}
// TypeScript 7 ships no in-process parser, so the panel's TS 6 alias supplies createSourceFile.
const { default: typescript } = await import(
  join(panel, 'node_modules/typescript6/lib/typescript.js')
);
try {
  if (!process.argv.includes('--skip-build')) run('pnpm', ['--filter', '@takazudo/zdtp', 'build']);
  run('pnpm', ['--filter', '@takazudo/zdtp', 'pack', '--pack-destination', scratch]);
  const tarballs = readdirSync(scratch).filter((name) => name.endsWith('.tgz'));
  assert.equal(tarballs.length, 1);
  const tarball = join(scratch, tarballs[0]);
  const { report, unexpected } = analyze(tarball);
  assert.deepEqual(unexpected, [], 'Unexpected ATTW findings');
  // An allowlist permits findings to disappear, including all of them.
  for (const kind of Object.keys(report.problems)) {
    assert.deepEqual(
      unexpectedProblems({ ...report, problems: { ...report.problems, [kind]: [] } }),
      [],
    );
  }
  assert.deepEqual(unexpectedProblems({ ...report, problems: {} }), []);
  writeFileSync(join(scratch, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
  const version = (name) =>
    JSON.parse(readFileSync(join(panel, 'node_modules', name, 'package.json'), 'utf8')).version;
  // Disable npm's peer auto-install: this must work because the package bundles
  // its own zudo-react runtime, rather than silently accepting a host-required
  // renderer peer.
  run(
    'npm',
    [
      'install',
      '--ignore-scripts',
      '--legacy-peer-deps',
      '--no-audit',
      '--no-fund',
      '--package-lock=false',
      tarball,
    ],
    scratch,
  );
  const imperativeManifest = JSON.parse(readFileSync(join(scratch, 'package.json'), 'utf8'));
  assert.deepEqual(Object.keys(imperativeManifest.dependencies), ['@takazudo/zdtp']);
  const packedManifest = JSON.parse(
    readFileSync(join(scratch, 'node_modules/@takazudo/zdtp/package.json'), 'utf8'),
  );
  assert.equal(
    packedManifest.dependencies.preact,
    undefined,
    'Packed panel must not depend on Preact',
  );
  assert.equal(
    packedManifest.peerDependencies?.preact,
    undefined,
    'No host Preact peer requirement',
  );
  writeFileSync(
    join(scratch, 'imperative-consumer.ts'),
    `import { configurePanel, type PanelConfig } from '@takazudo/zdtp';
import type { PanelConfig as AstroPanelConfig } from '@takazudo/zdtp/astro';
import * as server from '@takazudo/zdtp/server';
import * as testing from '@takazudo/zdtp/testing';
const config: PanelConfig = { storagePrefix: 'isolated', consoleNamespace: 'isolated',
  modalClassPrefix: 'isolated-modal', schemaId: 'isolated/v1', exportFilenameBase: 'isolated', tabs: [] };
const astroConfig: AstroPanelConfig = config;
export { astroConfig, server, testing };
export const mount = () => configurePanel(config);
`,
  );
  for (const mode of ['bundler', 'node16', 'nodenext']) {
    writeFileSync(
      join(scratch, 'tsconfig.imperative.json'),
      JSON.stringify({
        compilerOptions: {
          target: 'ES2022',
          module: mode === 'bundler' ? 'ESNext' : mode,
          moduleResolution: mode,
          strict: true,
          skipLibCheck: false,
          noEmit: true,
          types: [],
          lib: ['ES2022', 'DOM', 'DOM.Iterable'],
        },
        files: ['imperative-consumer.ts'],
      }),
    );
    run(
      'node',
      [
        join(panel, 'node_modules/typescript/bin/tsc'),
        '-p',
        join(scratch, 'tsconfig.imperative.json'),
      ],
      scratch,
    );
    console.log(
      `Packed imperative consumer without a host renderer: ${mode}, strict, skipLibCheck=false: PASS`,
    );
  }
  // Dashboard users supply zudo-react through their own zfb install (optional peer).
  run(
    'npm',
    [
      'install',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--package-lock=false',
      tarball,
      `@takazudo/zfb@${version('@takazudo/zfb')}`,
    ],
    scratch,
  );
  const installed = join(scratch, 'node_modules/@takazudo/zdtp');
  const index = join(installed, 'dist/index.d.ts');
  const original = readFileSync(index, 'utf8');
  assert.equal(cssImports(original).length, 0, 'Packed index.d.ts must not import CSS');
  assert.equal(
    cssImports(readFileSync(join(installed, 'dist/dashboard/index.d.ts'), 'utf8')).length,
    0,
    'Packed dashboard declarations must not import CSS',
  );
  writeFileSync(
    join(scratch, 'consumer.tsx'),
    `import * as panel from '@takazudo/zdtp';
import * as astro from '@takazudo/zdtp/astro';
import * as server from '@takazudo/zdtp/server';
import * as testing from '@takazudo/zdtp/testing';
import { TokenDashboard, type DashboardChrome, type TokenDashboardProps, type TabConfig } from '@takazudo/zdtp/dashboard';
import { mountTokenDashboard, type TokenDashboardHandle, type TokenDashboardProps as ClientProps } from '@takazudo/zdtp/dashboard/client';
const tabs: readonly TabConfig[] = [{ id: 'colors', label: 'Colors', tiers: [{
  id: 'palette', label: 'Palette', items: [{ id: 'blue', label: 'Blue', cssVar: '--blue',
    default: '#2563eb', type: { kind: 'color' } }],
}] }];
const chrome: DashboardChrome = 'host';
const props: TokenDashboardProps = { tabs, mode: 'dark', chrome, previewText: 'Custom specimen 日本語', previewOverrides: { '--blue': 'color' } };
export const dashboard = <TokenDashboard {...props} title="Declared tokens" id="tokens" />;
const clientProps: ClientProps = props;
export const mountDashboard = (host: HTMLElement): TokenDashboardHandle => mountTokenDashboard(host, clientProps);
export { panel, astro, server, testing };
`,
  );
  function typecheck(mode, allowFailure = false) {
    writeFileSync(
      join(scratch, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          target: 'ES2022',
          module: mode === 'bundler' ? 'ESNext' : mode,
          moduleResolution: mode,
          strict: true,
          skipLibCheck: false,
          noEmit: true,
          noUncheckedSideEffectImports: true,
          types: [],
          lib: ['ES2022', 'DOM', 'DOM.Iterable'],
          jsx: 'react-jsx',
          jsxImportSource: '@takazudo/zfb/zudo-react',
        },
        files: ['consumer.tsx'],
      }),
    );
    return run(
      'node',
      [join(panel, 'node_modules/typescript/bin/tsc'), '-p', join(scratch, 'tsconfig.json')],
      scratch,
      allowFailure,
    );
  }
  for (const mode of ['bundler', 'node16', 'nodenext']) {
    typecheck(mode);
    console.log(`Packed consumer: ${mode}, strict, skipLibCheck=false: PASS`);
  }
  // Run from the isolated consumer so both runtime and asset resolution use
  // the installed tarball, without workspace aliases or browser globals.
  writeFileSync(
    join(scratch, 'dashboard-ssr.mjs'),
    `import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { h } from '@takazudo/zfb/zudo-react';
import { renderToString } from '@takazudo/zfb/zudo-react/server';
import { TokenDashboard } from '@takazudo/zdtp/dashboard';
assert.equal(typeof window, 'undefined');
assert.equal(typeof document, 'undefined');
const tabs = [{ id: 'colors', label: 'Colors', tiers: [
  { id: 'palette', label: 'Palette', items: [{ id: 'blue', label: '<Blue & ink>',
    cssVar: '--blue', default: '#2563eb', type: { kind: 'color' } },
    { id: 'navy', label: 'Navy', cssVar: '--navy', default: '#172554', type: { kind: 'color' } }] },
  { id: 'aliases', label: 'Aliases', referencesTier: 'palette', items: [{ id: 'accent',
    label: 'Accent', cssVar: '--accent', default: 'blue', type: { kind: 'color' } }] },
] }];
for (const mode of ['light', 'dark']) {
  const html = renderToString(h(TokenDashboard, { tabs, mode, chrome: 'host' }));
  assert.equal((html.match(/data-chrome="host"/g) ?? []).length, 1);
  assert.equal((html.match(/role="listitem"/g) ?? []).length, 3);
  // This fixture is entirely mode-independent: specimens follow host chrome.
  assert.ok(html.includes('data-scheme="host"'));
  assert.ok(html.includes('color-scheme:inherit'));
  assert.ok(html.includes('--blue:#2563eb'));
  assert.ok(html.includes('--accent:var(--blue)'));
  assert.ok(html.includes('&lt;Blue &amp; ink'));
  assert.ok(!html.includes('<Blue'));
  assert.ok(!html.includes('<script') && !html.includes('tokenpanel-shell'));
}
const specimen = '<img src=x onerror=alert(1)> & 日本語' + String.fromCharCode(10) + 'Second line';
const listTabs = [{ id: 'specimens', label: 'Specimens', tiers: [
  { id: 'spacing', label: 'Spacing', preview: 'bar', items: [
    { id: 'zero', label: 'Zero', cssVar: '--zero', default: '0px', type: { kind: 'text' } },
    { id: 'large', label: 'Large', cssVar: '--large', default: '2048px', type: { kind: 'text' } },
    { id: 'negative', label: 'Negative', cssVar: '--negative', default: '-16px', type: { kind: 'text' } },
  ] },
  { id: 'type', label: 'Type', preview: 'size', items: [
    { id: 'body', label: 'Body', cssVar: '--body', default: '18px', type: { kind: 'text' } },
  ] },
] }];
const listHtml = renderToString(h(TokenDashboard, { tabs: listTabs, previewText: specimen }));
assert.equal((listHtml.match(/role="listitem"/g) ?? []).length, 4);
assert.equal((listHtml.match(/actual-size ruler/g) ?? []).length, 2);
assert.ok(listHtml.includes('inline-size:0px'));
assert.ok(listHtml.includes('inline-size:2048px'));
assert.ok(listHtml.includes('Ruler unavailable:'));
assert.ok(listHtml.includes('typography specimen'));
assert.match(listHtml, /&lt;img src=x onerror=alert[(]1[)](?:>|&gt;) &amp; 日本語/);
assert.ok(listHtml.includes('日本語' + String.fromCharCode(10) + 'Second line'));
assert.ok(!listHtml.includes('<img') && !listHtml.includes('<script'));
const emptySpecimen = renderToString(h(TokenDashboard, { tabs: listTabs, previewText: '' }));
assert.ok(!emptySpecimen.includes('Good typography'));
assert.ok(!emptySpecimen.includes('Second line'));
assert.match(emptySpecimen, /class="zdtp-dashboard__sample zdtp-dashboard__sample--size"[^>]*><\\/span>/);
const paletteHtml = renderToString(h(TokenDashboard, { tabs }));
assert.equal((paletteHtml.match(/palette stops/g) ?? []).length, 1);
const orderedVars = [...paletteHtml.matchAll(/data-css-var="([^"]+)"/g)].map((match) => match[1]);
assert.deepEqual(orderedVars, ['--blue', '--navy', '--accent']);
assert.ok(renderToString(h(TokenDashboard, { tabs: [] })).includes('No tokens declared.'));
const dashboardCss = readFileSync(new URL(import.meta.resolve('@takazudo/zdtp/dashboard/styles.css')), 'utf8');
const panelCss = readFileSync(new URL(import.meta.resolve('@takazudo/zdtp/styles.css')), 'utf8');
assert.ok(dashboardCss.includes('.zdtp-dashboard'));
assert.ok(!dashboardCss.includes('.tokenpanel-shell'));
assert.ok(!panelCss.includes('.zdtp-dashboard'));
`,
  );
  run(process.execPath, ['dashboard-ssr.mjs'], scratch);
  console.log(
    'Packed dashboard: plain Node SSR, both modes, aliases, ruler/palette/type layouts, custom multiline text, escaping, separate public CSS: PASS',
  );
  // Mutate only the unpacked tarball copy; repository dist stays untouched.
  for (const [name, mutated, signature] of [
    ['CSS import', `import './panel.css';\n${original}`, /TS2307|TS2882/],
    [
      'extensionless import',
      original.replace(/(from ["']\.\.?\/[^"']+)\.js(["'])/, '$1$2'),
      /TS2835|TS2834/,
    ],
  ]) {
    assert.notEqual(mutated, original, `${name} mutation must change the declaration`);
    writeFileSync(index, mutated);
    try {
      const result = typecheck('node16', true);
      assert.notEqual(result.status, 0, `${name} mutation must fail strict consumer compilation`);
      assert.match(result.stdout + result.stderr, signature);
      if (name === 'CSS import') assert.equal(cssImports(mutated).length, 1);
      // Pack the mutated installed package again to test the same ATTW policy.
      const packed = JSON.parse(
        run('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', scratch], installed)
          .stdout,
      );
      const analysis = analyze(join(scratch, packed[0].filename));
      if (name === 'extensionless import') {
        assert.ok(
          analysis.unexpected.some(
            (p) => p.kind === 'InternalResolutionError' && p.resolutionOption === 'node16',
          ),
        );
      }
      console.log(`Mutation rejected: ${name}`);
    } finally {
      writeFileSync(index, original);
    }
  }
  typecheck('node16');
  console.log(
    'Packed types: PASS (ATTW allowlist, three consumer modes, both mutations, allowlist improvements)',
  );
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
