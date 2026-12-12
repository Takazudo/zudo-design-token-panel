// Local `pnpm preview` configuration for zfb 9's packaged Cloudflare preview
// (`zfb-adapter-cloudflare package --mode preview` + `zfb preview`).
//
// zfb 9 serves the adapter's generated dist/_worker.js through Workerd and
// requires this file; it no longer hands off to `wrangler dev`. Production and
// preview deploys still use wrangler.toml through tools/cf-doc-pr-preview —
// keep the compatibility settings and asset handling here in step with it.
import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./dist/_worker.js" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "zudo-design-token-panel-local-preview",
    entrypoint,
    compatibilityDate: "2024-12-01",
    compatibilityFlags: ["nodejs_compat"],
    assets: { notFoundHandling: "404-page", runWorkerFirst: false },
    env: {
      ASSETS: bindings.assets(),
    },
  },
});
