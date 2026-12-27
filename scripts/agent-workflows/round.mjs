import { readFileSync } from 'node:fs';
export const gates = ['Build, test, typecheck, lint', 'Release helper tests'];
const sha = (value) => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);
const complete = (list, ids) =>
  Array.isArray(list) && list.length === ids.length && ids.every((id) => list.includes(id));

// The remote create must be atomic. A losing caller only reads the existing claim.
export async function claim(store, base) {
  if (!sha(base)) throw Error('Invalid base');
  const ref = 'refs/heads/release/zdtp-round';
  if (await store.createOnly(ref, base)) return { owner: true, base };
  const existing = await store.read(ref);
  if (!sha(existing)) throw Error('Unknown owner');
  return { owner: false, existing };
}

// Read-only projection. The operator still verifies live facts and follows docs/releasing.md.
export function decide({
  target,
  kind,
  main,
  develop,
  head,
  approval,
  evidence,
  destinations,
  targets,
  accepted,
  ci,
}) {
  if (target !== 'main' || kind !== 'release') return [];
  if (
    ![main, develop, head].every(sha) ||
    !Array.isArray(destinations) ||
    !destinations.length ||
    destinations.some((id) => typeof id !== 'string' || !id.trim()) ||
    new Set(destinations).size !== destinations.length ||
    ![approval, evidence].every(
      (record) =>
        record?.head === head &&
        record.base === main &&
        record.develop === develop &&
        complete(record.destinations, destinations),
    ) ||
    approval.authorized !== true ||
    !gates.every((name) => evidence.checks?.[name] === 'success')
  )
    throw Error('Refresh review and checks');
  if (
    !Array.isArray(targets) ||
    !complete(
      targets.map((t) => t.id),
      destinations,
    )
  )
    throw Error('Incomplete ledger');
  if (accepted === undefined && ci !== undefined) throw Error('CI without accepted merge');
  for (const t of targets) {
    const allowed = {
      skip: ['reason'],
      absent: ['attempted', 'registryConfirmed'],
      verified: ['attempted', 'registryConfirmed', 'provenance', 'reconciled'],
      'metadata-only': ['attempted', 'registryConfirmed', 'provenance', 'reconciled'],
    };
    if (
      !Object.hasOwn(allowed, t.state) ||
      Object.keys(t).some((k) => !['id', 'state', ...allowed[t.state]].includes(k))
    )
      throw Error('Unexpected delivery evidence');
    if (t.state === 'skip' && typeof t.reason === 'string' && t.reason.trim()) continue;
    if (
      t.state === 'absent' &&
      t.attempted === false &&
      t.registryConfirmed === true &&
      !('provenance' in t) &&
      !('reconciled' in t)
    )
      continue;
    if (
      ['verified', 'metadata-only'].includes(t.state) &&
      sha(accepted) &&
      t.provenance === accepted &&
      t.attempted === true &&
      t.registryConfirmed === true &&
      t.reconciled === true
    )
      continue;
    throw Error('Verify delivery state');
  }
  if (accepted === undefined) return [{ step: 'merge', head, base: main, develop }];
  if (
    !sha(accepted) ||
    accepted !== ci?.sha ||
    ci.ref !== 'main' ||
    ci.event !== 'push' ||
    ci.mergeHead !== head ||
    ci.mergeBase !== main ||
    !gates.every((name) => ci.checks?.[name] === 'success')
  )
    throw Error('Candidate blocked');
  return targets
    .filter((t) => !['verified', 'skip'].includes(t.state))
    .map((t) => ({
      step: t.state === 'metadata-only' ? 'finalize only' : 'verify release gate',
      id: t.id,
      sha: accepted,
    }));
}
if (import.meta.main) console.log(JSON.stringify(decide(JSON.parse(readFileSync(0, 'utf8')))));
