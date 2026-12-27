# zudo-design-token-panel — repo rules

Rules for the whole monorepo. `doc/AGENTS.md` (docs site) and `packages/zdtp/AGENTS.md` (the panel package) add workspace-specific rules.

## Public live demo split

`doc/` runs the pinned npm release of `@takazudo/zdtp`; `demos/zudowind/` and `demos/cssmodules/` run the workspace build and lead it. Never make them consume each other's copy to make versions look consistent (see "zdtp ↔ zudo-doc relationship" in `doc/AGENTS.md`).

- `https://zdtp-demo-zudowind.zudolab.dev/` (`demos/zudowind/`) — ZFB with zudo-wind, plus the vendored zudo-doc `PanelConfig`, prose pages, and the static token dashboard.
- `https://zdtp-demo-cssmodules.zudolab.dev/` (`demos/cssmodules/`) — ZFB with CSS Modules and `wind: false`.

The provenance badge on each demo is a load-bearing honesty mechanism; removing or weakening it is a regression. `PROVENANCE` is derived from git tag position, never from a version-string equality check, because that shortcut can label an unreleased build as `released`.

## Vite+ toolchain

`packages/zdtp` is built, tested and linted through Vite+ (`vp`), and `vp fmt` formats the code of the whole workspace. The `catalog:` block in `pnpm-workspace.yaml` pins it. pnpm, `mise.toml`, `tsc`, lefthook and mdx-formatter keep their jobs, and `doc/` and the demos build with zfb.

- Move the four catalog entries together. `npm view vite-plus@<version> dependencies` lists the matching `vite` and `vitest`.
- `vp test` runs once, also in a terminal. `vp test watch` watches.
- `pnpm format:code` formats js, mjs, cjs, ts, tsx, json and yaml files with the `fmt` settings in the root `vite.config.ts`. The pre-commit hook does the same for staged files, and CI checks the result. mdx-formatter owns Markdown and MDX.
- Tests import from `vite-plus/test`. The linter rejects `vitest`, and `pnpm exec vp lint src --fix` in `packages/zdtp` rewrites it.
- Never run `vp config` or `vp hooks enable`. They set `core.hooksPath`, and git then ignores the pre-push guard described below.

## Panel DOM hygiene

The panel renders inside host apps whose global CSS resets target tags. Summary of the rules (full rules, rationale and recipes in `packages/zdtp/AGENTS.md`):

- No host-stylable semantic tags (`h1`–`h6`, `p`, lists, tables, `a`, `pre`, `code`, sectioning elements, `details`/`summary`, …) in panel markup; use `div`/`span` with ARIA roles and `tokenpanel-` classes. Form controls (`input`, `select`, `textarea`, `label`, `form`, `option`, `dialog`, …) are allowed.
- SVGs stay, protected by the defensive `fill: currentColor !important` reset.
- Buttons are `<div role="button" tabIndex={0}>` with Enter/Space handlers; listbox children are `<div role="option">` without them.
- No progressive disclosure: all tokens visible, flat, in tier order. The only exception is the Palette-tab Edit-view ramp editor.
- One tier, one `<div role="heading" aria-level={3}>`; sub-grouping means more tiers.

## Worktree push policy (enforced)

Child agents in `worktrees/*/` commit locally only and report branch + SHAs; only the manager session at the repo root merges and pushes. Children pushing pre-empt the manager's merge and review, multiply CI runs on intermediate state, and have created stray PRs before.

`scripts/hooks/pre-push` blocks pushes from any linked worktree (detected by `--git-dir` ≠ `--git-common-dir`). It is installed by `pnpm install` (`prepare` → `scripts/install-git-hooks.sh`) or `pnpm init-worktree`. It is deliberately not in `lefthook.yml`, because lefthook reads config from the worktree's toplevel and would skip the guard there.

`ALLOW_WORKTREE_PUSH=1 git push ...` is a human-only emergency bypass. Agents never use it and never pass it to children; a blocked push is not retried.

## Development and delivery

Use Node 26.15.0 and pnpm 12.30.1 from mise.toml. Run `pnpm install --frozen-lockfile`, `pnpm b4push`, `pnpm test:release` and both Node commands below. Keep the independent lockfiles under tools/cf-* separate. Preserve the 1440 minute minimum age, scoped exclusions, build and trust policies.

Target ordinary work and main back-sync PRs at develop after cutover. Until it exists, coordinate migration work against main. Only reviewed frozen delivery PRs target main after cutover. Follow [docs/releasing.md](docs/releasing.md) for approval, candidate checks, OIDC and recovery. PR previews are isolated, main updates production sites, and npm requires a separately authorized release.

Codex and Grok Build Agents Window can read `.agents/skills/<name>/SKILL.md` directly. Use that exact path with one of `l-release`, `l-release-audit`, `l-release-recover`, `l-zudo-bump`, `l-deps-bump` if discovery is unavailable. Only act on explicit requests. Keep make-release and l-make-release as aliases. Read each common file once. Run `node scripts/agent-workflows/check.mjs --write` to regenerate adapters, then verify with:

```sh
node scripts/agent-workflows/check.mjs
node --test scripts/agent-workflows/contract.test.mjs
```
