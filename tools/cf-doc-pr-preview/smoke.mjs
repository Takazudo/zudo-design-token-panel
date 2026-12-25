import { setTimeout } from 'node:timers/promises';
import { productionHost, readAlias, readNamedAlias } from './contract.mjs';

const [url, number, kind] = process.argv.slice(2);
const purpose =
  kind === 'named' ? 'Named preview' : number === 'production' ? 'Production' : 'PR preview';
if (purpose === 'Production') {
  if (url !== `https://${productionHost}`) throw new Error('Unexpected production docs URL');
} else if (purpose === 'Named preview') {
  readNamedAlias(`Version Preview Alias URL: ${url}`, number);
} else {
  readAlias(`Version Preview Alias URL: ${url}`, number);
}

const checks = new Map([
  ['/', 200],
  ['/docs/getting-started/', 200],
  ['/cf-doc-deployment-missing/', 404],
  ['/_worker.js', 404],
  ['/_zfb_inner.mjs', 404],
  ['/.zfb-cloudflare-modules.json', 404],
]);

let last = '';
for (let attempt = 0; attempt < 8; attempt += 1) {
  const results = await Promise.all(
    [...checks].map(async ([path, expected]) => {
      const status = await fetch(`${url}${path}`, {
        redirect: 'manual',
        signal: AbortSignal.timeout(5000),
      })
        .then(async (response) => {
          await response.body?.cancel();
          return response.status;
        })
        .catch(() => 0);
      return { path, expected, status };
    }),
  );
  last = results.map(({ path, status }) => `${path}=${status}`).join(', ');
  if (
    results.some(
      ({ path, status }) =>
        ['/_worker.js', '/_zfb_inner.mjs', '/.zfb-cloudflare-modules.json'].includes(path) &&
        status >= 200 &&
        status < 300,
    )
  ) {
    throw new Error(`Private Worker module is publicly reachable: ${last}`);
  }
  if (results.every(({ expected, status }) => expected === status)) {
    console.log(`${purpose} HTTP smoke passed: ${last}`);
    process.exit(0);
  }
  if (attempt < 7) await setTimeout(5000);
}
throw new Error(`${purpose} HTTP smoke did not match expected statuses: ${last}`);
