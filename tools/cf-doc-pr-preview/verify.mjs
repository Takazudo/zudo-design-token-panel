import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { assertArtifact, readAlias } from "./contract.mjs";

const [mode, path, prNumber] = process.argv.slice(2);
if (mode === "artifact") {
  const root = resolve(import.meta.dirname, "../..");
  const n = assertArtifact(join(root, "doc/dist"), join(path, ".cloudflare/output/v1/workers/default"));
  console.log(`Verified PR preview Worker settings and ${n} byte-identical public assets`);
} else if (mode === "alias") {
  console.log(readAlias(readFileSync(path, "utf8"), prNumber));
} else {
  throw new Error("Expected artifact <scratch-dir> or alias <log-file> <PR-number>");
}
