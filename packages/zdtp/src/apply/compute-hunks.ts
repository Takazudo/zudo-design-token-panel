import { findDeclaration, readTokenBlocks } from './apply-token-overrides';

/** A single CSS custom-property change suitable for an apply preview. */
export interface ApplyHunk {
  cssVar: string;
  /** One-based line number of the declaration in the proposed file. */
  line: number;
  /** Complete declaration line before the rewrite. All its lines, when the value spans several. */
  before: string;
  /** Complete declaration line after the rewrite. */
  after: string;
  /** Neighbouring proposed-file lines, excluding the declaration itself. */
  context: {
    before: string[];
    after: string[];
  };
}

/** Returns a function that finds the lines of the declaration that Apply rewrites. */
function createLineFinder(source: string) {
  const blocks = readTokenBlocks(source);
  const lines = source.split('\n');
  const lineAt = (offset: number) => source.slice(0, offset).split('\n').length - 1;
  return (cssVar: string) => {
    const declaration = findDeclaration(blocks, cssVar);
    if (!declaration) return null;
    const first = lineAt(declaration.start);
    const end = lineAt(declaration.valueEnd) + 1;
    return { lines, first, end, text: lines.slice(first, end).join('\n') };
  };
}

/**
 * Compute one preview hunk per changed cssVar.
 *
 * `changedCssVars` is authoritative: unrelated textual differences never
 * become hunks. Input order is retained so the response follows request/apply
 * order, including when multiple declarations share one physical line.
 */
export function computeHunks(
  beforeSource: string,
  afterSource: string,
  changedCssVars: readonly string[],
  contextLineCount = 1,
): ApplyHunk[] {
  const findBefore = createLineFinder(beforeSource);
  const findAfter = createLineFinder(afterSource);
  const contextSize = Math.max(0, Math.floor(contextLineCount));

  return changedCssVars.flatMap((cssVar): ApplyHunk[] => {
    const before = findBefore(cssVar);
    const after = findAfter(cssVar);
    if (!before || !after) return [];
    const { lines, first, end } = after;
    return [
      {
        cssVar,
        line: first + 1,
        before: before.text,
        after: after.text,
        context: {
          before: lines.slice(Math.max(0, first - contextSize), first),
          after: lines.slice(end, end + contextSize),
        },
      },
    ];
  });
}
