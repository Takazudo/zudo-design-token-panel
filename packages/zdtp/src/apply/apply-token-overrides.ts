/**
 * Pure, IO-free CSS custom-property value replacement.
 *
 * `applyTokenOverrides(source, overrides)` rewrites the values of one or more
 * CSS custom properties inside the FIRST top-level `:root { ... }` block AND
 * the FIRST top-level `@theme { ... }` block (Tailwind v4 design-token scope)
 * of a CSS file. Every other character of the file stays. The module performs
 * no IO and no DOM access, and is safe to import in any environment.
 *
 * Behavior summary
 * ----------------
 * - Two top-level blocks are scanned: the FIRST top-level `:root { ... }` block
 *   and the FIRST top-level `@theme { ... }` block (first-of-each-kind only).
 *   Later blocks of either kind, blocks inside `@media`, `@layer` or
 *   `@supports`, and rules nested in a scanned block are IGNORED.
 * - `:root`-first-match-wins: for each override var, `:root` is tried first and
 *   `@theme` is the fallback. A var declared in BOTH blocks is rewritten only
 *   in `:root`.
 * - `@theme` accepts an optional modifier — `@theme`, `@theme inline`,
 *   `@theme static`, `@theme reference`, or a combination — because Tailwind v4
 *   prescribes `@theme inline` precisely when theme values reference other
 *   variables (the mainstream case). `:root` matching stays strict: a grouped
 *   selector such as `:root, html { ... }` is NOT treated as a `:root` block.
 * - When a var is declared more than once in a block, the declaration that the
 *   browser uses is rewritten: the last one, or the last one with `!important`.
 * - The value is what stands between the `:` and the end of the declaration,
 *   without the whitespace and comments around it and without `!important`.
 *   All of those stay in the file (`css-scanner.ts`).
 * - An override that equals the current value lands in `unchanged`. Applying the
 *   same overrides twice therefore gives byte-identical output.
 * - `unknownOutsideBlock` (#508): a whole-file scan (ignoring the "first
 *   block of each kind" and "no nesting" restrictions above) reclassifies any
 *   `unknown` key that IS declared somewhere in the file, so callers can tell
 *   "declared, but outside a scanned block" apart from "genuinely absent".
 *
 * The override values are written as they are. A caller that gets them from
 * outside must pass them through `normalizeValue` (`css-scanner.ts`) first.
 */

import { normalizeValue, scanCss, type CssBlock, type CssDeclaration } from './css-scanner';

export interface ApplyResult {
  /** The new CSS file contents (byte-identical to `source` when nothing
   *  changed, including the "no scannable block" case). */
  updated: string;
  /** cssVar names actually rewritten (new value differs from old). */
  changed: string[];
  /** cssVar names present in a scanned block whose value already matched the
   *  override. */
  unchanged: string[];
  /** cssVar names in `overrides` that were not found in EITHER the first
   *  top-level `:root` block or the first top-level `@theme` block (the name
   *  is absent, or neither block exists). */
  unknown: string[];
  /**
   * Subset of `unknown` (#508): cssVar names that ARE declared somewhere in
   * `source` — found by a whole-file scan, not restricted to the two scanned
   * blocks — but outside both of them, so nothing was rewritten. Typical
   * causes: the declaration sits in a nested block (`@media`/`@layer`/
   * `@supports`, or a rule nested in a scanned block), a grouped selector
   * (`:root, html { ... }`), or a SECOND top-level `:root`/`@theme` block (the
   * scanner only reads the first of each kind). Lets callers distinguish
   * "declared, but Apply doesn't rewrite this location" from "genuinely absent /
   * typo'd name" — the remaining `unknown` entries not in this list.
   */
  unknownOutsideBlock: string[];
}

/**
 * Thrown by {@link applyTokenOverridesOrThrow} when the source has neither a
 * top-level `:root { ... }` block nor a top-level `@theme { ... }` block. Lets
 * the dev-API handler surface a diagnostic message without having to probe the
 * result shape.
 */
export class NoTokenBlockError extends Error {
  constructor(
    message = 'No top-level ":root { ... }" or "@theme { ... }" block found in source.',
  ) {
    super(message);
    this.name = 'NoTokenBlockError';
    Object.setPrototypeOf(this, NoTokenBlockError.prototype);
  }
}

/** The declarations of a scanned block that the browser uses, by name. */
type UsedDeclarations = ReadonlyMap<string, CssDeclaration>;

export interface TokenBlocks {
  root: UsedDeclarations | undefined;
  theme: UsedDeclarations | undefined;
  /** Every custom property that is declared anywhere in the file. */
  declared: ReadonlySet<string>;
}

/** Read the two blocks of `source` that Apply rewrites. */
export function readTokenBlocks(source: string): TokenBlocks {
  const file = scanCss(source);
  const find = (selector: RegExp) => file.blocks.find(({ prelude }) => selector.test(prelude));
  // A block such as `.dark:root { ... }` counts only in a file without a plain `:root`.
  const root = find(/(?:^|, ?):root$/) ?? find(/:root$/);
  const theme = find(/^@theme(?: [\w-]+)*$/);
  return {
    root: root && usedDeclarations(root),
    theme: theme && usedDeclarations(theme),
    declared: collectNames(file),
  };
}

function usedDeclarations({ declarations }: CssBlock): UsedDeclarations {
  const used = new Map<string, CssDeclaration>();
  for (const declaration of declarations) {
    const isOverruled = used.get(declaration.name)?.isImportant && !declaration.isImportant;
    if (!isOverruled) used.set(declaration.name, declaration);
  }
  return used;
}

function collectNames(block: CssBlock, names = new Set<string>()): Set<string> {
  for (const { name } of block.declarations) names.add(name);
  for (const inner of block.blocks) collectNames(inner, names);
  return names;
}

/** The name may come with or without the leading `--`. */
function toCssVar(name: string): string {
  return name.startsWith('--') ? name : `--${name}`;
}

/** The declaration of `name` that Apply rewrites. */
export function findDeclaration(blocks: TokenBlocks, name: string): CssDeclaration | undefined {
  const cssVar = toCssVar(name);
  return blocks.root?.get(cssVar) ?? blocks.theme?.get(cssVar);
}

/**
 * Rewrite `overrides` into the first top-level `:root { ... }` block AND the
 * first top-level `@theme { ... }` block of `source`, returning an
 * {@link ApplyResult} describing the outcome.
 *
 * If `source` has neither block, the function returns `source` unchanged with
 * every key routed to `unknown` — the companion {@link applyTokenOverridesOrThrow}
 * raises {@link NoTokenBlockError} in that case so callers that need a hard
 * failure can distinguish it from a file where merely none of the overrides
 * matched.
 */
export function applyTokenOverrides(
  source: string,
  overrides: Record<string, string>,
): ApplyResult {
  const blocks = readTokenBlocks(source);
  const edits = new Map<CssDeclaration, string>();
  const changed: string[] = [];
  const unchanged: string[] = [];
  const unknown: string[] = [];

  for (const [key, override] of Object.entries(overrides)) {
    const declaration = findDeclaration(blocks, key);
    if (!declaration) {
      unknown.push(key);
      continue;
    }
    const current = source.slice(declaration.valueStart, declaration.valueEnd);
    if (normalizeValue(current) === override) {
      unchanged.push(key);
    } else {
      changed.push(key);
      edits.set(declaration, override);
    }
  }

  // The last edit comes first, so that the offsets of the others stay valid.
  let updated = source;
  for (const [{ valueStart, valueEnd }, value] of [...edits].sort(
    ([a], [b]) => b.valueStart - a.valueStart,
  )) {
    updated = updated.slice(0, valueStart) + value + updated.slice(valueEnd);
  }

  const unknownOutsideBlock = unknown.filter((key) => blocks.declared.has(toCssVar(key)));

  return { updated, changed, unchanged, unknown, unknownOutsideBlock };
}

/**
 * Throwing variant. Same shape as {@link applyTokenOverrides} except it
 * raises {@link NoTokenBlockError} when the source has neither a top-level
 * `:root { ... }` block nor a top-level `@theme { ... }` block, instead of
 * returning every override under `unknown`. Use this from server-side handlers
 * where "no writable token block" is a fatal configuration problem rather than
 * an expected state.
 */
export function applyTokenOverridesOrThrow(
  source: string,
  overrides: Record<string, string>,
): ApplyResult {
  if (!hasApplicableTokenBlock(source)) {
    throw new NoTokenBlockError();
  }
  return applyTokenOverrides(source, overrides);
}

/**
 * Low-level predicate exposed primarily for callers that want to report a
 * precise diagnostic without running a full rewrite. Returns `true` iff the
 * source contains at least one scannable top-level token block — a `:root`
 * block OR a `@theme` block. Consistent with the {@link applyTokenOverridesOrThrow}
 * throw condition (which fires only when this returns `false`).
 */
export function hasApplicableTokenBlock(source: string): boolean {
  const { root, theme } = readTokenBlocks(source);
  return root !== undefined || theme !== undefined;
}
