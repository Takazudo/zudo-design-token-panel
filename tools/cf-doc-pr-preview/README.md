# Docs PR preview uploader

Only `.github/workflows/pr-checks.yml` uses this isolated toolchain. Production
and named branch previews still use `doc/wrangler.toml` and the repository's
Wrangler pin. The two demo deploy lanes have their own toolchain.

The ZFB build emits a Worker entry and an inner module. Copy both outside
the public assets directory before `cf build`. The cf CLI delegates bundling
to the isolated Wrangler pin, keeping `nodejs_compat`, the `ASSETS` binding,
and assets-first/404 handling. The prepared Worker has no custom-domain
routes; `cf workers versions create --prebuilt` uploads a version to the
existing Worker without routing production traffic to it. The workflow keeps
its current `CF_WORKERS_DEPLOY` and `no-preview` gates.

The artifact verifier requires an identical public file inventory and hashes,
a closed Worker config and module manifest, and the private Worker files
absent from the public asset tree. If ZFB's adapter output or the production
config changes, re-evaluate this contract instead of bypassing the check.
Live smoke gates check the established PR alias, including 404s for both
private modules.

Run locally after the normal frozen install:

```sh
pnpm --filter doc build
pnpm --dir tools/cf-doc-pr-preview install --frozen-lockfile
node --test tools/cf-doc-pr-preview/contract.test.mjs
PREVIEW_DIR="$(mktemp -d)"
node tools/cf-doc-pr-preview/prepare.mjs "$PREVIEW_DIR"
ln -s "$PWD/tools/cf-doc-pr-preview/node_modules" "$PREVIEW_DIR/node_modules"
(cd "$PREVIEW_DIR" && ./node_modules/.bin/cf build)
node tools/cf-doc-pr-preview/verify.mjs artifact "$PREVIEW_DIR"
(cd "$PREVIEW_DIR" && ./node_modules/.bin/cf workers versions create --prebuilt --dry-run --preview-alias pr-123)
```

Delete your temporary preview directory after verification. For rollback,
revert the PR-preview workflow and tools change; the previous Wrangler
configuration and production path remain in place.
