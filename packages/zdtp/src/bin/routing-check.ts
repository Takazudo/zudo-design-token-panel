import { resolve } from 'node:path';
import { resolveWriteTarget } from '../server/path-safety';
import type { ApplyRoutingMap } from '../server/load-routing';

export interface UnsafeRoutingTarget {
  prefix: string;
  path: string;
}

/**
 * Return every routing entry the apply handler would reject with
 * "Path not allowed". Resolution mirrors `createApplyHandler`: each target is
 * resolved against `rootDir` and checked with `resolveWriteTarget(writeRoot, ...)`.
 */
export function findUnsafeRoutingTargets(
  routing: ApplyRoutingMap,
  rootDir: string,
  writeRoot: string,
): UnsafeRoutingTarget[] {
  return Object.entries(routing)
    .filter(([, path]) => resolveWriteTarget(writeRoot, resolve(rootDir, path)) === null)
    .map(([prefix, path]) => ({ prefix, path }));
}

export function formatUnsafeRoutingTargets(
  unsafe: readonly UnsafeRoutingTarget[],
  writeRoot: string,
): string {
  const lines = unsafe.map(({ prefix, path }) => `  - "${prefix}" -> ${path}`);
  return (
    `routing has ${unsafe.length} target(s) outside --write-root (${writeRoot}) ` +
    `or not ending in .css (a symlink counts as the file it leads to); ` +
    `apply would reject them:\n${lines.join('\n')}`
  );
}

/**
 * `loadRoutingFromFile` errors carry their own `[design-token-panel]
 * loadRoutingFromFile:` lead-in; drop it so the bin's line reads once.
 */
export function describeRoutingLoadError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return message.replace(/^\[design-token-panel\] (?:loadRoutingFromFile: )?/, '');
}
