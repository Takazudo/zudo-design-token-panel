#!/usr/bin/env node
// Release helper CLI for @takazudo/zdtp. Procedure: docs/releasing.md.
// Dependency-free (Node 26.15.0 + git, and `gh` for GitHub writes).
//
// Exit codes: 0 ok · 1 refused/failed · 2 usage · 3 inconclusive or pending (re-check later)
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import * as cmd from './commands.mjs';
import { createIo } from './io.mjs';
import { ReleaseError } from './lib.mjs';

const USAGE = `usage: node scripts/release/release.mjs <command> [options]

  preflight [--route direct|pr]          environment + capability check (read-only)
  status [--version V] [--sha SHA]       tag / npm / GitHub Release / runs → resume decision
  gate --sha SHA                         candidate gate (version, main, ci.yml for SHA, tag, dist-tags)
  tag --sha SHA [--via git|api]          create the v<version> tag at the gated SHA (never moves a tag)
  find-run --ref REF [--sha SHA] [--since ISO] [--event push|workflow_dispatch] [--wait]
  dispatch --ref REF [--dry-run]         dispatch release.yml (dry run on a branch, or real at an existing tag)

  Actions-only (release.yml):
  actions-gate                           uses GITHUB_REF, GITHUB_SHA, DRY_RUN
  publish --version V --dist-tag T
  verify-registry --version V --sha SHA [--published-run-id ID] [--audit-signatures]
  finalize --version V --sha SHA

  Actions-only (release-coordinator.yml; uses GITHUB_REF):
  coordinate-gate --version V --sha SHA       read-only checks before tagging
  coordinate-tag --version V --sha SHA        create v<V> at SHA via the API (idempotent)
  coordinate-dispatch --version V --sha SHA   dispatch release.yml at v<V> unless a run is active/succeeded`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    route: { type: 'string' },
    version: { type: 'string' },
    sha: { type: 'string' },
    via: { type: 'string' },
    ref: { type: 'string' },
    since: { type: 'string' },
    event: { type: 'string' },
    wait: { type: 'boolean' },
    'dry-run': { type: 'boolean' },
    'dist-tag': { type: 'string' },
    'published-run-id': { type: 'string' },
    'audit-signatures': { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
  },
});

const io = createIo();
process.chdir(execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim());
const print = (o) => console.log(JSON.stringify(o, null, 2));

async function main() {
  const [command] = positionals;
  switch (command) {
    case 'preflight': {
      const r = await cmd.preflight(io, { route: values.route });
      for (const c of r.checks) console.log(`${c.level.padEnd(4)}  ${c.name}: ${c.detail}`);
      return r.ok ? 0 : 1;
    }
    case 'status':
      print(await cmd.status(io, { version: values.version, sha: values.sha }));
      return 0;
    case 'gate': {
      try {
        const g = await cmd.gateCandidate(io, { sha: values.sha, requireCi: true });
        print({
          ok: true,
          version: g.version,
          tag: g.tag,
          distTag: g.distTag,
          tagState: g.tagState,
          ciRun: g.ci.run.html_url ?? g.ci.run.id,
          decision: g.decision,
        });
        return 0;
      } catch (e) {
        if (e.code === 'CI_PENDING') {
          console.error(`${e.message}\nWatch it: gh run watch ${e.details.run.id} --exit-status`);
          return 3;
        }
        throw e;
      }
    }
    case 'tag':
      print(await cmd.createTag(io, { sha: values.sha, via: values.via ?? 'git' }));
      return 0;
    case 'find-run': {
      const run = await cmd.findRun(io, {
        ref: values.ref,
        sha: values.sha,
        since: values.since,
        event: values.event,
        waitAttempts: values.wait ? 18 : 1,
      });
      print({
        id: run.id,
        event: run.event,
        sha: run.head_sha,
        status: run.status,
        conclusion: run.conclusion,
        url: run.html_url,
      });
      return 0;
    }
    case 'dispatch': {
      const run = await cmd.dispatch(io, { ref: values.ref, dryRun: Boolean(values['dry-run']) });
      print({
        id: run.id,
        sha: run.head_sha,
        url: run.html_url,
        watch: `gh run watch ${run.id} --exit-status`,
      });
      return 0;
    }
    case 'actions-gate':
      await cmd.actionsGate(io);
      return 0;
    case 'publish':
      await cmd.publish(io, { version: values.version, distTag: values['dist-tag'] });
      return 0;
    case 'verify-registry': {
      const r = await cmd.verifyRegistry(io, {
        version: values.version,
        sha: values.sha,
        publishedRunId: values['published-run-id'] || undefined,
        auditSignatures: Boolean(values['audit-signatures']),
      });
      if (r.inconclusive) {
        console.error(r.message);
        return 3;
      }
      print(r);
      io.summary(
        `### Registry read-back\n\`\`\`json\n${JSON.stringify(r.evidence, null, 2)}\n\`\`\``,
      );
      return 0;
    }
    case 'finalize':
      print(await cmd.finalize(io, { version: values.version, sha: values.sha }));
      return 0;
    case 'coordinate-gate': {
      try {
        const g = await cmd.coordinateGate(io, { version: values.version, sha: values.sha });
        for (const w of g.warnings) console.log(`::warning title=Release coordinator::${w}`);
        io.setOutput('tag', g.tag);
        io.setOutput('tag_state', g.tagState);
        io.setOutput('mode', g.mode);
        io.setOutput('decision', g.decision.action);
        io.summary(
          [
            `### Coordinator gate (${g.mode === 'resume' ? 'resume: tag already at this SHA' : 'new candidate'})`,
            `- version: \`${g.version}\` → dist-tag \`${g.distTag}\``,
            `- commit: \`${g.sha}\` (main is \`${g.candidate.mainHead ?? 'unknown'}\`, ${g.candidate.behind ?? '?'} commit(s) ahead)`,
            `- coordinator: ${io.env.GITHUB_WORKFLOW_REF ?? 'local'} @ \`${io.env.GITHUB_SHA ?? '-'}\`, run ${io.env.GITHUB_RUN_ID ?? '-'} attempt ${io.env.GITHUB_RUN_ATTEMPT ?? '-'}`,
            `- ci.yml run: ${g.ci.run.html_url ?? g.ci.run.id}`,
            `- tag: \`${g.tag}\` (${g.tagState})`,
            `- registry: ${g.decision.reason}`,
            ...g.warnings.map((w) => `- ⚠️ ${w}`),
          ].join('\n'),
        );
        print({
          ok: true,
          mode: g.mode,
          version: g.version,
          tag: g.tag,
          tagState: g.tagState,
          distTag: g.distTag,
          ciRun: g.ci.run.html_url ?? g.ci.run.id,
          candidate: g.candidate,
          warnings: g.warnings,
          decision: g.decision,
        });
        return 0;
      } catch (e) {
        if (e.code === 'CI_PENDING') {
          console.error(`${e.message}\nWait for that run, then dispatch the coordinator again.`);
          return 3;
        }
        throw e;
      }
    }
    case 'coordinate-tag': {
      const r = await cmd.coordinateTag(io, { version: values.version, sha: values.sha });
      io.summary(
        `### Tag\n- \`${r.tag}\` ${r.created ? 'created' : 'already present'} at \`${values.sha}\``,
      );
      print(r);
      return 0;
    }
    case 'coordinate-dispatch': {
      const r = await cmd.coordinateDispatch(io, { version: values.version, sha: values.sha });
      const run = r.run
        ? `${r.run.url ?? r.run.id} (run ${r.run.id}, attempt ${r.run.attempt}, \`${r.run.sha}\`)`
        : 'none';
      io.summary(
        `### Release run\n- ${r.reason}\n- release.yml run: ${run}\n- registry/Release state when checked: \`${r.state}\`` +
          (r.state === 'complete'
            ? ''
            : '\n- This coordinator only started or found the run. The release is complete when that run is green and `release.mjs status` reports `complete`.'),
      );
      print(r);
      return 0;
    }
    default:
      console.error(USAGE);
      return values.help ? 0 : 2;
  }
}

main().then(
  (code) => process.exit(code),
  (e) => {
    if (e instanceof ReleaseError) {
      // Workflow-command annotations end at a newline; encode it so multi-line diagnostics stay in the annotation.
      console.error(
        `::error::[${e.code}] ${e.message.replace(/%/g, '%25').replace(/\r?\n/g, '%0A')}`,
      );
      if (e.message.includes('\n')) console.error(e.message);
      if (e.details) console.error(JSON.stringify(e.details, null, 2));
      process.exit(e.code === 'USAGE' ? 2 : e.inconclusive ? 3 : 1);
    }
    console.error(e);
    process.exit(1);
  },
);
