# Docs Cloudflare packaging

The PR preview, named branch preview, and production deploy workflows use
this isolated toolchain. The two demo deploy lanes have their own toolchain.

The ZFB build emits a Worker entry and an inner module. Copy both outside
the public assets directory before `cf build`. The cf CLI delegates bundling
to the isolated Wrangler pin, keeping `nodejs_compat`, the `ASSETS` binding,
and assets-first/404 handling. The prepared preview Worker has no custom-domain routes; `cf workers versions create --prebuilt` uploads a version to the
existing Worker without routing production traffic to it. The workflow keeps
its current `CF_WORKERS_DEPLOY` and `no-preview` gates. Production uses
explicit production mode and requires exactly the existing `zdtp.zudolab.dev`
custom domain. PR CI checks the production artifact without credentials.
Main publishes only the verified prebuilt artifact from that same run,
under the existing production and skip-message gates.

The artifact verifier requires an identical public file inventory and hashes,
a closed Worker config and module manifest, and the private Worker files
absent from the public asset tree. If ZFB's adapter output or the production
config changes, re-evaluate this contract instead of bypassing the check.
Live smoke gates check the established PR alias, including 404s for both
private modules. Named previews keep their existing branch slug and status and PR
comment behavior; the version upload and public checks are gated by
`CF_WORKERS_DEPLOY`, and the named alias is verified before reporting success.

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

Validate the production package without credentials with:

```sh
PRODUCTION_DIR="$(mktemp -d)"
bash tools/cf-doc-pr-preview/validate-production.sh "$PRODUCTION_DIR"
```

Delete your temporary directories after verification. For rollback, revert the
production workflow change; the Wrangler configuration remains in place.
