# Dependency review

Default to a plan. Dry-run permits metadata and native advisory reads only. Never install, copy, edit pins or locks, commit or publish in dry-run. Run from the repository root. Use the pinned Node and pnpm in mise.toml.

For first-party work inspect the resolver output. Review previous and proposed versions, stale tags, peer ranges, catalogs, overrides and all preserved specs. Request a decision on graduation. Compare published release notes and package diffs for API, defaults, migration and consumer impact. Check ZUDO_DEPS_PINS.md, vendored resources, generated outputs, templates and co-version pins even when manifests are unchanged. Keep doc on an exact published panel and demos on workspace. Adapt consumers and regenerate only reviewed outputs. After explicit approval use the exported apply(tree, changes) with the reviewed snapshot or recheck immutable registry inputs before --apply.

## Composite invocation

Run `node scripts/agent-workflows/dependencies.mjs --json --dry-run` for a plan, or call composite once from Node with dryRun false and interactive review and applyRoot callbacks for an explicitly requested update. It inventories once, runs pnpm audit --json at every pnpm lock root (npm audit --json only for npm), and incorporates the local first-party plan once. Stop on lookup, auth, transport or parse errors. Preserve raw reports. Never interpret a missing report as zero advisories.

In review reconcile those rows with manager-native outdated data and published advisory fixes. Check affected dependency paths, available patch/minor versions and peer compatibility. Return a Map keyed by affected lock directory only after review of all plans. For a planning-only CLI session use the same returned rows in the subsequent manual edits without resolving again. No automatic unrelated majors, force fixes, blanket overrides, suppressed advisories or policy relaxation. Preserve scoped exceptions, including cf@1.4.0 in tools/cf-demos.

In applyRoot apply one combined plan per root, install there using its pinned manager, review lock diffs and repeat frozen installs. Never npm install in a pnpm workspace. Run pnpm b4push, relevant packed consumer checks and each affected tool's contract tests. Compare final native reports against baseline by advisory, package, path and severity. Record old/new versions, rationale, tests, residual advisories, blocked lookups and unresolved migrations per root. No release is implied.
