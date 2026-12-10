import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parse } from "smol-toml";

export const workerName = "zudo-design-token-panel";
export const privateFiles = new Set([".assetsignore", "_worker.js", "_zfb_inner.mjs"]);

const workerBase = {
  name: workerName,
  compatibilityDate: "2024-12-01",
  compatibilityFlags: ["nodejs_compat"],
  workersDev: false,
  previewUrls: true,
  assets: {
    htmlHandling: "auto-trailing-slash",
    notFoundHandling: "404-page",
    runWorkerFirst: false,
  },
};

export function previewConfiguration(toml) {
  const source = parse(toml);
  assert.deepEqual(
    { ...source, assets: { ...source.assets }, routes: source.routes?.map((route) => ({ ...route })) },
    {
      name: workerName,
      main: "./dist/_worker.js",
      compatibility_date: workerBase.compatibilityDate,
      compatibility_flags: workerBase.compatibilityFlags,
      workers_dev: false,
      preview_urls: true,
      assets: {
        directory: "./dist",
        binding: "ASSETS",
        not_found_handling: "404-page",
        run_worker_first: false,
      },
      routes: [{ pattern: "zdtp.zudolab.dev", custom_domain: true }],
    },
    "Production config drifted; re-evaluate the PR preview contract",
  );
  return { ...workerBase, entrypoint: "./worker/_worker.js" };
}

export function assertPrivateExclusions(assetsIgnore) {
  assert.deepEqual(
    assetsIgnore.trim().split(/\r?\n/).sort(),
    ["/_worker.js", "/_zfb_inner.mjs"],
    "ZFB adapter asset exclusions drifted; re-evaluate the PR preview contract",
  );
}

export function inventory(directory, exclude = new Set(), prefix = "") {
  return Object.fromEntries(
    readdirSync(join(directory, prefix), { withFileTypes: true }).flatMap((entry) => {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (exclude.has(path)) return [];
      if (entry.isDirectory()) return Object.entries(inventory(directory, exclude, path));
      assert(entry.isFile(), `Unexpected build entry: ${path}`);
      return [[path, createHash("sha256").update(readFileSync(join(directory, path))).digest("hex")]];
    }),
  );
}

export function assertArtifact(source, output) {
  const sourceAssets = inventory(source, privateFiles);
  for (const required of ["index.html", "404.html", "_redirects"]) {
    assert(Object.hasOwn(sourceAssets, required), `Missing required asset: ${required}`);
  }
  const preparedAssets = inventory(join(output, "assets"));
  const mismatches = [...new Set([...Object.keys(sourceAssets), ...Object.keys(preparedAssets)])]
    .filter((path) => sourceAssets[path] !== preparedAssets[path]);
  assert.equal(mismatches.length, 0, `PR preview asset mismatches: ${mismatches.slice(0, 10).join(", ")}`);

  const { manifest, ...settings } = JSON.parse(readFileSync(join(output, "worker.config.json"), "utf8"));
  assert.deepEqual(settings, { ...workerBase, env: { ASSETS: { type: "assets" } } });
  assert.deepEqual(manifest, {
    type: "complete",
    mainModule: "_worker.js",
    modules: { "_worker.js": { type: "esm" } },
  });
  assert(readFileSync(join(output, "bundle/_worker.js")).length > 0, "Missing bundled adapter");
  return Object.keys(sourceAssets).length;
}

export function readAlias(report, number) {
  assert(/^[1-9][0-9]*$/.test(number), "Invalid PR number");
  const alias = `https://pr-${number}-${workerName}.takazudo.workers.dev`;
  const expected = `Version Preview Alias URL: ${alias}`;
  assert(
    report.split(/\r?\n/).some((line) => line === expected || line === `│  ${expected}`),
    "Cloudflare CLI did not report the exact expected PR preview alias",
  );
  return alias;
}
