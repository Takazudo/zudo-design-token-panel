import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [demo, op, alias, message] = process.argv.slice(2);
if (
  !['cssmodules', 'zudowind'].includes(demo) ||
  !['verify', 'deploy', 'preview', 'verify-preview'].includes(op) ||
  (op === 'preview' && (!/^pr-[0-9]+$/.test(alias ?? '') || !message))
) {
  throw new Error('Expected a known demo and a supported cf operation.');
}
const root = fileURLToPath(new URL('../', import.meta.url));
const work = resolve(root, 'demos', demo);
const manifestPath = resolve(root, 'tools/cf-demos/node_modules/cf/package.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const binary = resolve(dirname(manifestPath), manifest.bin.cf);
const args = {
  verify: ['deploy', './dist', '--no-provision', '--dry-run'],
  deploy: ['deploy', './dist', '--no-provision'],
  preview: [
    'workers',
    'versions',
    'create',
    './dist',
    '--preview-alias',
    alias,
    '--message',
    message,
  ],
  'verify-preview': [
    'workers',
    'versions',
    'create',
    './dist',
    '--preview-alias',
    'pr-0',
    '--dry-run',
  ],
}[op];
const result = spawnSync(process.execPath, [binary, ...args], { cwd: work, stdio: 'inherit' });
if (result.status !== 0) process.exit(result.status ?? 1);
if (op === 'verify' || op === 'verify-preview') {
  const dirs = [
    resolve(work, 'dist'),
    resolve(work, '.cloudflare/output/v1/workers/default/assets'),
  ];
  const [expected, actual] = dirs.map((dir) =>
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => relative(dir, resolve(entry.parentPath, entry.name)))
      .sort(),
  );
  if (
    !expected.length ||
    expected.length !== actual.length ||
    expected.some(
      (entry, index) =>
        entry !== actual[index] ||
        !readFileSync(resolve(dirs[0], entry)).equals(readFileSync(resolve(dirs[1], entry))),
    )
  ) {
    throw new Error('cf output does not match the complete built demo.');
  }
  const config = JSON.parse(
    readFileSync(resolve(work, '.cloudflare/output/v1/workers/default/worker.config.json'), 'utf8'),
  );
  if (
    config.name !== 'zdtp-demo-' + demo ||
    config.compatibilityDate !== '2026-09-05' ||
    config.workersDev !== false ||
    config.previewUrls !== true ||
    JSON.stringify(config.domains) !== JSON.stringify(['zdtp-demo-' + demo + '.zudolab.dev']) ||
    config.assets?.notFoundHandling !== 'none' ||
    config.assets?.htmlHandling !== 'auto-trailing-slash'
  ) {
    throw new Error('cf output does not match the deployed demo contract.');
  }
  console.log(
    'Verified ' + expected.length + ' bytes-matched demo assets and worker configuration.',
  );
}
