/**
 * A small scanner for the CSS syntax that decides where a declaration or a block
 * ends: comments, strings, escapes, `url()` and brackets. It follows the browser
 * (https://drafts.csswg.org/css-syntax-3/) also in rare cases, because a value
 * that the two read differently could write past its own declaration.
 */

export interface CssDeclaration {
  /** With its escapes resolved. */
  name: string;
  /** Offset of the name. */
  start: number;
  /** The value alone, without the comments around it and without `!important`. */
  valueStart: number;
  valueEnd: number;
  isImportant: boolean;
}

export interface CssBlock {
  /** The selector or at-rule before the `{`, with one space for each gap and comment. */
  prelude: string;
  /** The custom properties that are declared directly in the block. */
  declarations: CssDeclaration[];
  blocks: CssBlock[];
}

interface Token {
  /**
   * `mark` is a single other character. `broken` is a string, comment, escape or
   * `url()` that has no end or can't be read.
   */
  kind: 'trivia' | 'word' | 'text' | 'mark' | 'broken';
  end: number;
}

/** One token, or a bracket pair with all that is in it. */
interface Component {
  start: number;
  end: number;
}

const CLOSERS: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}' };

const SPACES = /[ \t\n\r\f]*/y;
/** Names, numbers with their unit, and what follows a `#` or `@`. A NUL counts as U+FFFD. */
const WORD =
  /(?:[\w\0\u0080-\uffff-]|\\(?:[\da-fA-F]{1,6}(?:\r\n|[ \t\n\r\f])?|[^\n\r\f\da-fA-F]))*/y;
/** Up to the closing quote, or to a newline, where a string without one ends. */
const STRING =
  /(["'])(?:(?!\1)[^\\\n\r\f]|\\(?:[\da-fA-F]{1,6}(?:\r\n|[ \t\n\r\f])?|\r\n|[^\da-fA-F]))*(\1)?/y;
const URL_CONTENT = /(?:[^)\\]|\\[\s\S])*/y;
/** Quotes, brackets, control characters, whitespace that isn't at the end, and a `\` that escapes nothing. */
const NOT_IN_URL = /["'()[\]{}\\]|[ \t\n\r\f][^ \t\n\r\f]|[^\P{Cc}\0\t\n\r\f\u0080-\u009f]/u;
const ESCAPE = /\\(?:([\da-fA-F]{1,6})(?:\r\n|[ \t\n\r\f])?|([^\n\r\f]))/g;

/** `pattern` must be sticky, and must match an empty text too. */
function matchEnd(pattern: RegExp, css: string, at: number): number {
  pattern.lastIndex = at;
  pattern.test(css);
  return pattern.lastIndex;
}

function resolveEscapes(word: string): string {
  return word.replace(ESCAPE, (_, hex: string | undefined, character: string) => {
    if (hex === undefined) return character;
    const code = parseInt(hex, 16);
    return String.fromCodePoint(code > 0 && code <= 0x10ffff ? code : 0xfffd);
  });
}

function readToken(css: string, at: number): Token {
  const spacesEnd = matchEnd(SPACES, css, at);
  if (spacesEnd > at) return { kind: 'trivia', end: spacesEnd };

  if (css.startsWith('/*', at)) {
    const close = css.indexOf('*/', at + 2);
    return close === -1 ? { kind: 'broken', end: css.length } : { kind: 'trivia', end: close + 2 };
  }

  // One token, so that `<!--url(` holds a URL.
  if (css.startsWith('<!--', at)) return { kind: 'text', end: at + 4 };

  STRING.lastIndex = at;
  const string = STRING.exec(css);
  if (string) return { kind: string[2] ? 'text' : 'broken', end: STRING.lastIndex };

  const wordEnd = matchEnd(WORD, css, at);
  if (wordEnd === at) return { kind: css[at] === '\\' ? 'broken' : 'mark', end: at + 1 };
  const word = css.slice(at, wordEnd);
  const isFunction = css[wordEnd] === '(';
  // `#url(` and `@url(` hold no URL.
  const isUrl =
    isFunction &&
    !'#@'.includes(css[at - 1] ?? ' ') &&
    resolveEscapes(word).toLowerCase() === 'url';
  const token = (isUrl && readPlainUrl(css, wordEnd + 1)) || { kind: 'word', end: wordEnd };
  // PostCSS overlooks escapes in the name of a function, and reads a URL in `\,url(`.
  return isFunction && word.includes('\\') ? { ...token, kind: 'broken' } : token;
}

/** Read an unquoted URL up to its `)`. A quoted one is a normal function with a string. */
function readPlainUrl(css: string, from: number): Token | null {
  const start = matchEnd(SPACES, css, from);
  if (css[start] === '"' || css[start] === "'") return null;
  const close = matchEnd(URL_CONTENT, css, start);
  if (css[close] !== ')') return { kind: 'broken', end: css.length };
  const content = css.slice(start, close);
  // `[`, `{` and `/*` are fine for a browser, but PostCSS and Tailwind look for their ends.
  const isBroken = content.includes('/*') || NOT_IN_URL.test(content.replace(ESCAPE, 'x'));
  return { kind: isBroken ? 'broken' : 'text', end: close + 1 };
}

/**
 * Read up to one of the marks in `stops` that stands outside of all brackets, or
 * to the end. `isWhole` tells whether every string, comment and bracket on the
 * way is closed, and every closing bracket has its opening one.
 */
function readComponents(
  css: string,
  from: number,
  stops: string,
): { components: Component[]; end: number; isWhole: boolean } {
  const components: Component[] = [];
  const open: string[] = [];
  let isWhole = true;
  let start = from;
  let at = from;
  while (at < css.length && (open.length > 0 || !stops.includes(css[at]))) {
    const { kind, end } = readToken(css, at);
    if (open.length === 0) start = at;
    if (kind === 'mark') {
      const mark = css[at];
      if (mark in CLOSERS) open.push(CLOSERS[mark]);
      else if (mark === open.at(-1)) open.pop();
      else if (')]}'.includes(mark)) isWhole = false;
    }
    // PostCSS starts a comment at `\/*`.
    if (kind === 'broken' || css.startsWith('\\/*', end - 2)) isWhole = false;
    if (kind !== 'trivia' && open.length === 0) components.push({ start, end });
    at = end;
  }
  return { components, end: at, isWhole: isWhole && open.length === 0 };
}

/** Read the blocks of a file, and the custom properties in them. The result stands for the file. */
export function scanCss(css: string): CssBlock {
  let at = css.startsWith('\ufeff') ? 1 : 0;

  const skipTrivia = (extra = ''): void => {
    while (at < css.length) {
      const { kind, end } = readToken(css, at);
      if (kind !== 'trivia' && !extra.includes(css[at])) return;
      at = end;
    }
  };

  /** Read the custom property declaration at `at`. Without one, nothing is read. */
  const readDeclaration = (): CssDeclaration | null => {
    const start = at;
    const nameEnd = matchEnd(WORD, css, at);
    const name = resolveEscapes(css.slice(start, nameEnd));
    at = nameEnd;
    if (name.startsWith('--')) skipTrivia();
    if (!name.startsWith('--') || css[at] !== ':') {
      at = start;
      return null;
    }
    const { components, end } = readComponents(css, at + 1, ';}');
    at = end;
    const [bang, word] = components.slice(-2);
    const isImportant =
      word !== undefined &&
      css.slice(bang.start, bang.end) === '!' &&
      resolveEscapes(css.slice(word.start, word.end)).toLowerCase() === 'important';
    const value = isImportant ? components.slice(0, -2) : components;
    const valueStart = value[0]?.start ?? (isImportant ? bang.start : end);
    return { name, start, valueStart, valueEnd: value.at(-1)?.end ?? valueStart, isImportant };
  };

  /** Read into `block` up to its `}`, which is not read, or to the end of the file. */
  const fill = (block: CssBlock): void => {
    for (;;) {
      skipTrivia(';');
      if (at >= css.length || css[at] === '}') return;
      const declaration = readDeclaration();
      if (declaration) {
        block.declarations.push(declaration);
        continue;
      }
      const { components, end } = readComponents(css, at, ';{}');
      at = end;
      if (css[at] !== '{') continue;
      at += 1;
      const inner: CssBlock = {
        prelude: joinPrelude(css, components),
        declarations: [],
        blocks: [],
      };
      fill(inner);
      // The file ends inside a block that has no `}`.
      if (at >= css.length) return;
      block.blocks.push(inner);
      at += 1;
    }
  };

  const file: CssBlock = { prelude: '', declarations: [], blocks: [] };
  // A `}` too many ends nothing.
  for (; at < css.length; at += 1) fill(file);
  return file;
}

function joinPrelude(css: string, components: readonly Component[]): string {
  return components
    .map(({ start, end }, i) => {
      const hasGap = i > 0 && components[i - 1].end < start;
      return (hasGap ? ' ' : '') + css.slice(start, end);
    })
    .join('');
}

/** A newline means the same as a space, except after a `\` in a string. */
function joinLines(value: string): string {
  let joined = '';
  for (let at = 0; at < value.length;) {
    const { end } = readToken(value, at);
    const token = value.slice(at, end);
    const isString = /^["']/.test(token);
    joined += token.replace(/\r\n|[\n\r\f]/g, (_, offset: number) =>
      isString && token[offset - 1] === '\\' ? '\n' : ' ',
    );
    at = end;
  }
  return joined;
}

/**
 * `value` as it goes into a declaration: with a space for each newline outside of
 * strings, and without the whitespace and comments around it. Null when it isn't
 * one whole value, and would thereby change what stands after it in the file. A
 * `;` or `!` is fine only in brackets, strings and `url()`.
 */
export function normalizeValue(value: string): string | null {
  const { components, end, isWhole } = readComponents(value, 0, ';!');
  if (!isWhole || end < value.length) return null;
  return joinLines(value.slice(components[0]?.start ?? 0, components.at(-1)?.end ?? 0));
}
