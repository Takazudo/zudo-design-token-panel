# Zudo Design Token Panel — docs site

The public docs site (https://zdtp.zudolab.dev/), a [zudo-doc](https://github.com/zudolab/zudo-doc) host on ZFB. It is intentionally minimal: `zfb.config.ts` plus MDX content. Layout, chrome, islands, default tokens and the doc routes ship from `@takazudo/zudo-doc`; fields not set in `zfb.config.ts` use the package defaults (see `ZudoDocConfig` in your editor).

## Host rules

- **CSS:** keep `@layer zw-reset, zd-flow;` and the theme-before-feature import order in `src/styles/global.css`. Token overrides go in ordinary `:root`; no Tailwind directives, no scanning package `dist/` files.
- **JSX:** extend `@takazudo/zudo-doc/tsconfig.base.json` without React/Preact JSX aliases. The panel owns a separate zudo-react render tree; never pass its VNodes into native host JSX or Island JSON props.
- **Chrome customization:** use `src/chrome-bindings.tsx` (`defineChromeBindings`, the `Header`/`Footer`/`Sidebar`/`Toc`/`Breadcrumb`/`DocPager` slots or `headerRightComponents`). Do not fork a route stub for presentational changes. `npx zudo-doc eject` only copies source; follow its remediation before expecting the copy to render.
- **Route stubs:** `pages/docs/[[...slug]].tsx` and `pages/[locale]/docs/[[...slug]].tsx` keep explicit host route ownership and local adaptations (listed in `ZUDO_DEPS_PINS.md`). Keep their native JSX, untranslated-page fallback and URL/base-path behavior; don't delete them. Keep the direct route imports of `src/chrome-bindings`: the virtual host-callables channel alone does not guarantee static island discovery.
- **Panel bootstrap:** `src/panel-bootstrap.tsx` keeps an early header click across native SPA swaps (the header trigger stays clickable while a navigation is still fetching, so that click must survive the swap). Package code still owns lazy loading, cancellation, configuration and the panel runtime. The current-host probe covers first-load, pending-navigation and incoming-unhydrated clicks.
- **Doc history:** custom bindings use the server `DocHistoryBoundary`; keep server fallback markup outside JSON Island props.

## Commands

- `pnpm dev` runs `dev:zfb` (port 4321) and `dev:history` (port 4322). `run-p` swallows trailing args, so pass zfb flags to `pnpm run dev:zfb <flags>` directly.
- `pnpm dev:network` binds zfb to `0.0.0.0`. **Trusted networks only:** the `/doc-history/*` proxy also serves your git doc history, including unpublished local commits, to the LAN.
- `pnpm build` (static export to `dist/`), `pnpm check` (types), `pnpm preview` (Cloudflare Build Output served through Workerd). Production and PR-preview deploys go through `wrangler.toml` and `tools/cf-doc-pr-preview/`; `dist/.zfb-cloudflare-modules.json` must stay out of the public assets.
- Always start the dev server through `dev:zfb` (or `dev:zfb:network`), which selects eager boot (`ZFB_DEV_BOOT_LAZY=0`) so local dev and current-host CI run the same mode; keep transport identity checks enabled. Cold-lazy route discovery once produced incompatible native island identities during SPA navigation. Keep this until upstream ZFB claims cold-lazy transport identity safety; a passing lazy-mode probe is not proof, because it was never shown to catch the original failure.

## zdtp ↔ zudo-doc relationship

`doc/` consumes an exact published `@takazudo/zdtp` version; never force-link it to `packages/zdtp`. The pin governs which panel *build* the site embeds, not what the prose may describe: docs may document `main` behavior ahead of the release, as the note at the top of `getting-started/index.mdx` states publicly. Read the two together as one rule.

The split is deliberate and about honesty: `doc/` answers what can be installed from npm, while `demos/cssmodules/` and `demos/zudowind/` run the workspace build. Do not make a workspace demo consume the pinned copy, or `doc/` the workspace package, to make versions look consistent. When the pin moves, update the getting-started pages from the published pin and the two demos.

To exercise unpublished panel changes in a real zfb consumer, use `demos/zudowind/` (`?manifest=zudo-doc` loads the zudo-doc `PanelConfig` vendored by `scripts/vendor-consumer-manifest.mjs`, which stamps the source version). To run an unpublished panel in this doc site itself:

```sh
bash scripts/doc-with-local-panel.sh
```

It builds and packs `packages/zdtp`, installs a temporary copy of this site with a file override for the tarball, prints the served panel version and runs `pnpm dev`; the temporary copy is removed on exit and the committed `doc/package.json` and lockfile are never touched. Treat a version or peer mismatch as a failed consumer check. The override lives in the temporary `pnpm-workspace.yaml` because pnpm 12 does not read a package-level `pnpm` field.

The informational `consumer-smoke` CI job does the same against the built site in Chromium (panel tabs mount, SPA remount and persistence, no console errors). Reproduce it with `scripts/verify-packed-remount-consumer.sh --panel-tarball <path.tgz>` (or `--panel-version <version>`). Only the current doc host is checked; the old ZFB 2 / zudo-doc 5 host is no longer supported. The weekly `.github/workflows/consumer-drift.yml` re-exams the latest published zudo-doc and the packed demos; see the comments there.

## Content conventions

- Frontmatter: `title` is required; `description`, `sidebar_position` (drives sidebar order) and `category` are optional.
- No h1 (`#`) in content: the frontmatter title renders as h1. Start at `##`.
- Admonitions (`:::note`, `:::tip`, `:::info`, `:::warning`, `:::danger`, `:::caution`, `:::details`) take an optional **bracketed** title: `:::note[Custom Title]`. Docusaurus-style `{title="..."}` is **not supported**: MDX parses the braces as JS, so the build fails with `ReferenceError: title is not defined` or the title is silently dropped.
- Global MDX components need no import: `<CategoryNav>`, `<CategoryTreeNav>`, `<SiteTreeNavDemo>`, `<Tabs>`/`<TabItem>`, `<CodeGroup>`, `<MathBlock>`. Reference: https://zudo-doc.zudolab.dev/docs/components/

## i18n

- English (default) `/docs/...` from `src/content/docs/`; Japanese `/ja/docs/...` from `src/content/docs-ja/`, mirroring the English structure. Add or change pages in both.
- `/docs/claude/` is generated (English only) from this directory's `CLAUDE.md` and `doc/.claude/` resources by the `docSources` feature; don't hand-edit it. The generated pages are committed, and without a local docSources manifest (fresh clone, CI) the build refuses to overwrite a page whose source changed. After editing this file or a skill, delete the matching page under `src/content/docs/claude/`, rebuild, and commit the regenerated page.

## Changelog

Per-version EN/JA pages under `src/content/docs*/changelog/` are the source of truth. The docs build generates `../packages/zdtp/CHANGELOG.md` from the English pages; do not edit that file by hand.
