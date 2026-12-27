import { spawnSync } from 'node:child_process';
import { inventory, plan } from './resolve-bumps.mjs';

export function audit({ dir, manager }, execute = spawnSync) {
  const { status, stdout, error } = execute(manager, ['audit', '--json'], {
    cwd: dir,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  if (error || ![0, 1].includes(status))
    throw Error('Audit unavailable at ' + dir, { cause: error });
  const report = JSON.parse(stdout);
  const counts = report?.metadata?.vulnerabilities;
  const fields = ['info', 'low', 'moderate', 'high', 'critical'];
  if (
    !counts ||
    fields.some((k) => !Number.isSafeInteger(counts[k]) || counts[k] < 0) ||
    Object.keys(counts).some((k) => ![...fields, 'total'].includes(k))
  )
    throw Error('Malformed counts');
  const total = fields.reduce((n, k) => n + counts[k], 0);
  if (('total' in counts && total !== counts.total) || !Number.isSafeInteger(total))
    throw Error('Contradictory counts');
  if (report.error || !Number.isInteger(total) || total < 0 || (!total && status))
    throw Error('Incomplete audit at ' + dir);
  return { dir, total, report };
}
export async function composite({
  root = '.',
  filters = [],
  lookup,
  inspect = audit,
  dryRun = true,
  review,
  applyRoot,
} = {}) {
  const tree = inventory(root);
  const before = tree.roots.map((r) => inspect(r));
  const firstParty = await plan(tree, filters, lookup);
  const result = { before, firstParty };
  if (dryRun) return result;
  const approved = await review(result, tree);
  if (
    !(approved instanceof Map) ||
    !approved.size ||
    [...approved.keys()].some((dir) => !tree.roots.some((r) => r.dir === dir))
  )
    throw Error('Missing reviewed plan');
  for (const r of tree.roots) if (approved.has(r.dir)) await applyRoot(r, approved.get(r.dir));
  return { ...result, after: tree.roots.map((r) => inspect(r)) };
}
if (import.meta.main) {
  const args = process.argv.slice(2);
  if (
    args.some((a) => !['--dry-run', '--json', 'all'].includes(a) && !/^@takazudo\/[\w.-]+$/.test(a))
  )
    throw Error('Planning only');
  console.log(
    JSON.stringify(
      await composite({ filters: args.filter((a) => !a.startsWith('--')) }),
      null,
      args.includes('--json') ? 0 : 2,
    ),
  );
}
