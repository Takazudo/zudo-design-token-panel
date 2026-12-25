import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'smol-toml';

export const productionHost = 'zdtp.zudolab.dev';
export const workerName = 'zudo-design-token-panel';
// zfb 9's Cloudflare adapter also writes .zfb-cloudflare-modules.json (its module manifest);
// it is build metadata, never a public asset.
export const privateFiles = new Set([
  '.assetsignore',
  '.zfb-cloudflare-modules.json',
  '_worker.js',
  '_zfb_inner.mjs',
]);

const workerBase = {
  name: workerName,
  compatibilityDate: '2024-12-01',
  compatibilityFlags: ['nodejs_compat'],
  workersDev: false,
  previewUrls: true,
  assets: {
    htmlHandling: 'auto-trailing-slash',
    notFoundHandling: '404-page',
    runWorkerFirst: false,
  },
};

export function deploymentConfiguration(toml, mode) {
  assert(['preview', 'production'].includes(mode), 'Expected preview or production mode');
  const source = parse(toml);
  assert.deepEqual(
    {
      ...source,
      assets: { ...source.assets },
      routes: source.routes?.map((route) => ({ ...route })),
    },
    {
      name: workerName,
      main: './dist/_worker.js',
      compatibility_date: workerBase.compatibilityDate,
      compatibility_flags: workerBase.compatibilityFlags,
      workers_dev: false,
      preview_urls: true,
      assets: {
        directory: './dist',
        binding: 'ASSETS',
        not_found_handling: '404-page',
        run_worker_first: false,
      },
      routes: [{ pattern: productionHost, custom_domain: true }],
    },
    'Production config drifted; re-evaluate the docs deployment contract',
  );
  return { ...expectedSettings(mode), entrypoint: './worker/_worker.js' };
}

export function previewConfiguration(toml) {
  return deploymentConfiguration(toml, 'preview');
}

function expectedSettings(mode) {
  return { ...workerBase, ...(mode === 'production' ? { domains: [productionHost] } : {}) };
}

export function assertPrivateExclusions(assetsIgnore) {
  assert.deepEqual(
    assetsIgnore.trim().split(/\r?\n/).sort(),
    ['/.zfb-cloudflare-modules.json', '/_worker.js', '/_zfb_inner.mjs'],
    'ZFB adapter asset exclusions drifted; re-evaluate the docs deployment contract',
  );
}

export function inventory(directory, exclude = new Set(), prefix = '') {
  return Object.fromEntries(
    readdirSync(join(directory, prefix), { withFileTypes: true }).flatMap((entry) => {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (exclude.has(path)) return [];
      if (entry.isDirectory()) return Object.entries(inventory(directory, exclude, path));
      assert(entry.isFile(), `Unexpected build entry: ${path}`);
      return [
        [
          path,
          createHash('sha256')
            .update(readFileSync(join(directory, path)))
            .digest('hex'),
        ],
      ];
    }),
  );
}

export function assertProductionBuildContext(output) {
  const { buildContext } = JSON.parse(readFileSync(join(output, 'config.json'), 'utf8'));
  assert.deepEqual(
    buildContext,
    { isPreview: false, mode: 'production' },
    'Expected an explicitly built, non-preview production artifact',
  );
}

export function assertArtifact(source, output, mode = 'preview') {
  assert(['preview', 'production'].includes(mode), 'Expected preview or production mode');
  const sourceAssets = inventory(source, privateFiles);
  for (const required of ['index.html', '404.html', '_redirects']) {
    assert(Object.hasOwn(sourceAssets, required), `Missing required asset: ${required}`);
  }
  const preparedAssets = inventory(join(output, 'assets'));
  const mismatches = [
    ...new Set([...Object.keys(sourceAssets), ...Object.keys(preparedAssets)]),
  ].filter((path) => sourceAssets[path] !== preparedAssets[path]);
  assert.equal(
    mismatches.length,
    0,
    `Docs deployment asset mismatches: ${mismatches.slice(0, 10).join(', ')}`,
  );

  const { manifest, ...settings } = JSON.parse(
    readFileSync(join(output, 'worker.config.json'), 'utf8'),
  );
  assert.deepEqual(settings, { ...expectedSettings(mode), env: { ASSETS: { type: 'assets' } } });
  assert.deepEqual(manifest, {
    type: 'complete',
    mainModule: '_worker.js',
    modules: { '_worker.js': { type: 'esm' } },
  });
  assert(readFileSync(join(output, 'bundle/_worker.js')).length > 0, 'Missing bundled adapter');
  return Object.keys(sourceAssets).length;
}

export function readAlias(report, number) {
  assert(/^[1-9][0-9]*$/.test(number), 'Invalid PR number');
  return readVersionAlias(report, `pr-${number}`);
}

export function readNamedAlias(report, slug) {
  assert(
    /^(?:preview|expreview(?:-[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)?)$/.test(slug) && slug.length <= 39,
    'Invalid named preview slug',
  );
  return readVersionAlias(report, slug);
}

function readVersionAlias(report, slug) {
  const alias = `https://${slug}-${workerName}.takazudo.workers.dev`;
  const expected = `Version Preview Alias URL: ${alias}`;
  assert(
    report.split(/\r?\n/).some((line) => line === expected || line === `│  ${expected}`),
    'Cloudflare CLI did not report the exact expected preview alias',
  );
  return alias;
}
