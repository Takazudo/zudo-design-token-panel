import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  assertPrivateExclusions,
  inventory,
  deploymentConfiguration,
  privateFiles,
} from './contract.mjs';

const root = resolve(import.meta.dirname, '../..');
const scratch = realpathSync(process.argv[2]);
assert.deepEqual(readdirSync(scratch), [], 'Use a fresh empty docs packaging directory');

const source = join(root, 'doc/dist');
const mode = process.argv[3] ?? 'preview';
const config = deploymentConfiguration(readFileSync(join(root, 'doc/wrangler.toml'), 'utf8'), mode);
assertPrivateExclusions(readFileSync(join(source, '.assetsignore'), 'utf8'));
inventory(source); // Reject non-regular files and symlinks before any copy.

const copyOptions = { force: false, errorOnExist: true };
mkdirSync(join(scratch, 'worker'));
for (const file of ['_worker.js', '_zfb_inner.mjs']) {
  cpSync(join(source, file), join(scratch, 'worker', file), copyOptions);
}
cpSync(source, join(scratch, 'assets'), {
  ...copyOptions,
  recursive: true,
  filter: (path) => ![...privateFiles].some((file) => path === join(source, file)),
});
cpSync(join(import.meta.dirname, 'package.json'), join(scratch, 'package.json'), copyOptions);
writeFileSync(
  join(scratch, 'cloudflare.config.ts'),
  `
import { bindings, defineConfig } from "cf/config";
export default defineConfig({
  worker: { ...${JSON.stringify(config)}, env: { ASSETS: bindings.assets() } },
});
`,
  { flag: 'wx' },
);
writeFileSync(
  join(scratch, 'wrangler.config.ts'),
  'export default { assetsDirectory: "./assets", sendMetrics: false };\n',
  { flag: 'wx' },
);
