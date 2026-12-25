import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

import {
  assertArtifact,
  assertPrivateExclusions,
  assertProductionBuildContext,
  deploymentConfiguration,
  previewConfiguration,
  readAlias,
  readNamedAlias,
} from './contract.mjs';

const root = resolve(import.meta.dirname, '../..');
const toml = readFileSync(join(root, 'doc/wrangler.toml'), 'utf8');
const alias = 'https://pr-123-zudo-design-token-panel.takazudo.workers.dev';

test('PR configuration preserves the adapter but not production routes', () => {
  const config = previewConfiguration(toml);
  assert.equal(config.entrypoint, './worker/_worker.js');
  assert.equal(config.workersDev, false);
  assert.equal(config.previewUrls, true);
  assert.deepEqual(config.compatibilityFlags, ['nodejs_compat']);
  assert(!Object.hasOwn(config, 'routes'));
  assert(!Object.hasOwn(config, 'domains'));
});

test('production configuration retains exactly the current custom domain', () => {
  const prod = deploymentConfiguration(toml, 'production');
  assert.deepEqual(prod, { ...previewConfiguration(toml), domains: ['zdtp.zudolab.dev'] });
  assert.throws(() =>
    deploymentConfiguration(toml.replace('zdtp.zudolab.dev', 'other.example'), 'production'),
  );
  assert.throws(() => deploymentConfiguration(toml, 'prod'));
});

test('rejects drift in the source bindings and preview/exclusion contract', () => {
  assert.throws(() => previewConfiguration(toml.replace('binding = "ASSETS"', 'binding = "NEW"')));
  assert.throws(() =>
    previewConfiguration(toml.replace('preview_urls = true', 'preview_urls = false')),
  );
  assert.throws(() => assertPrivateExclusions('/_worker.js\n'));
  assert.throws(() => assertPrivateExclusions('/_worker.js\n/_zfb_inner.mjs\n'));
  assert.doesNotThrow(() =>
    assertPrivateExclusions('/_worker.js\n/_zfb_inner.mjs\n/.zfb-cloudflare-modules.json\n'),
  );
});

test('requires the exact cf alias report, not a version hash or other Worker', () => {
  assert.equal(readAlias(`Version Preview Alias URL: ${alias}\n`, '123'), alias);
  assert.equal(readAlias(`│  Version Preview Alias URL: ${alias}\n`, '123'), alias);
  for (const report of [
    `Version Preview URL: ${alias}`,
    `Version Preview Alias URL: ${alias}.example.net`,
    `Version Preview Alias URL: ${alias.replace('pr-123', 'pr-124')}`,
    `Version Preview Alias URL: ${alias.replace('token-panel', 'other-worker')}`,
    `Version Preview Alias URL: ${alias.replace('takazudo', 'other-account')}`,
  ])
    assert.throws(() => readAlias(report, '123'));
  assert.throws(() => readAlias(`Version Preview Alias URL: ${alias}`, '0'));
});

test('named aliases preserve preview and expreview branch slugs only', () => {
  for (const slug of ['preview', 'expreview', 'expreview-feat-x', `expreview-${'a'.repeat(29)}`]) {
    const url = `https://${slug}-zudo-design-token-panel.takazudo.workers.dev`;
    assert.equal(readNamedAlias(`│  Version Preview Alias URL: ${url}\n`, slug), url);
    assert.throws(() => readNamedAlias(`Version Preview URL: ${url}`, slug));
    assert.throws(() => readNamedAlias(`Version Preview Alias URL: ${url}.example.net`, slug));
    assert.throws(() =>
      readNamedAlias(
        `Version Preview Alias URL: ${url.replace('token-panel', 'other-worker')}`,
        slug,
      ),
    );
  }
  for (const slug of [
    '',
    'pr-123',
    'Expreview-X',
    'expreview/a',
    'expreview-a-',
    `expreview-${'a'.repeat(30)}`,
  ]) {
    assert.throws(() => readNamedAlias('', slug), /Invalid named preview slug/);
  }
});

test('verifies the full public asset inventory and rejects exposed modules', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'zdtp-preview-test-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const source = join(folder, 'dist');
  const output = join(folder, 'output');
  mkdirSync(source);
  mkdirSync(join(output, 'assets'), { recursive: true });
  mkdirSync(join(output, 'bundle'));
  for (const path of ['index.html', '404.html', '_redirects']) {
    writeFileSync(join(source, path), `fixture: ${path}\n`);
    cpSync(join(source, path), join(output, 'assets', path));
  }
  writeFileSync(join(source, '_worker.js'), 'internal');
  writeFileSync(join(source, '_zfb_inner.mjs'), 'internal');
  writeFileSync(join(source, '.zfb-cloudflare-modules.json'), 'internal');
  writeFileSync(join(output, 'bundle/_worker.js'), 'fixture bundle');

  const { entrypoint, ...settings } = previewConfiguration(toml);
  const worker = {
    ...settings,
    env: { ASSETS: { type: 'assets' } },
    manifest: {
      type: 'complete',
      mainModule: '_worker.js',
      modules: { '_worker.js': { type: 'esm' } },
    },
  };
  const workerConfig = join(output, 'worker.config.json');
  writeFileSync(workerConfig, JSON.stringify(worker));

  assert.equal(assertArtifact(source, output), 3);
  for (const module of [
    '_worker.js',
    '_zfb_inner.mjs',
    '.assetsignore',
    '.zfb-cloudflare-modules.json',
  ]) {
    const candidate = join(output, 'assets', module);
    writeFileSync(candidate, 'must not be public');
    assert.throws(() => assertArtifact(source, output), /asset mismatches/);
    rmSync(candidate);
  }
  writeFileSync(workerConfig, JSON.stringify({ ...worker, domains: ['zdtp.zudolab.dev'] }));
  assert.throws(() => assertArtifact(source, output));
  assert.equal(assertArtifact(source, output, 'production'), 3);
  const metadata = join(output, 'config.json');
  for (const buildContext of [
    undefined,
    { isPreview: false },
    { isPreview: true, mode: 'production' },
  ]) {
    writeFileSync(metadata, JSON.stringify({ buildContext }));
    assert.throws(() => assertProductionBuildContext(output), /non-preview production artifact/);
  }
  writeFileSync(
    metadata,
    JSON.stringify({ buildContext: { isPreview: false, mode: 'production' } }),
  );
  assert.doesNotThrow(() => assertProductionBuildContext(output));
  writeFileSync(workerConfig, JSON.stringify({ ...worker, domains: ['other.example'] }));
  assert.throws(() => assertArtifact(source, output, 'production'));
  writeFileSync(workerConfig, JSON.stringify(worker));
  assert.throws(() => assertArtifact(source, output, 'production'));
  writeFileSync(join(output, 'assets/_redirects'), 'changed');
  assert.throws(() => assertArtifact(source, output), /asset mismatches/);
});
