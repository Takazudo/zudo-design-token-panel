import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  assertArtifact,
  assertProductionBuildContext,
  readAlias,
  readNamedAlias,
} from './contract.mjs';

const [command, path, parameter] = process.argv.slice(2);
if (command === 'artifact') {
  const root = resolve(import.meta.dirname, '../..');
  const mode = parameter ?? 'preview';
  const output = join(path, '.cloudflare/output/v1');
  if (mode === 'production') assertProductionBuildContext(output);
  const n = assertArtifact(join(root, 'doc/dist'), join(output, 'workers/default'), mode);
  console.log(`Verified ${mode} Worker settings and ${n} byte-identical public assets`);
} else if (command === 'alias') {
  console.log(readAlias(readFileSync(path, 'utf8'), parameter));
} else if (command === 'named-alias') {
  console.log(readNamedAlias(readFileSync(path, 'utf8'), parameter));
} else {
  throw new Error(
    'Expected artifact <scratch-dir> [preview|production] or alias <log-file> <PR-number> or named-alias <log-file> <branch-slug>',
  );
}
