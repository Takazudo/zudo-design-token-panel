// The browser decides where a value ends and which declaration counts. Apply has to agree.
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { applyTokenOverrides } from '../apply-token-overrides';
import { normalizeValue } from '../css-scanner';
import { AMBIGUOUS_VALUES, HOSTILE_VALUES, WHOLE_VALUES } from './_css-values';

const NEXT_RULE = '.next { --next: 1; }';
const NAMES = ['--a', '--b', '--c'];
const sheet = new CSSStyleSheet();

beforeAll(() => {
  document.adoptedStyleSheets = [sheet];
});
afterAll(() => {
  document.adoptedStyleSheets = [];
});

/** What the page gets from `css`, or null when the rule after `:root` is no longer read as such. */
function readPage(css: string) {
  sheet.replaceSync(css);
  const [root, next, ...others] = sheet.cssRules as Iterable<CSSRule> as CSSStyleRule[];
  if (root?.selectorText !== ':root' || next?.cssText !== NEXT_RULE || others.length > 0)
    return null;
  const read = (style: CSSStyleDeclaration, names: readonly string[]) =>
    Object.fromEntries(names.map((name) => [name, style.getPropertyValue(name)]));
  return {
    declared: read(root.style, [...root.style].sort()),
    used: read(getComputedStyle(document.documentElement), NAMES),
  };
}

/** Whether `value` stays inside of its declaration, and the browser takes it. */
function isWhole(value: string): boolean {
  const middle = readPage(`:root { --a: 1; --b: ${value} end !important; --c: 1 } ${NEXT_RULE}`);
  const last = readPage(`:root { --a: 1; --b:${value}} ${NEXT_RULE}`);
  return (
    JSON.stringify(middle?.declared) ===
      JSON.stringify({ '--a': '1', '--b': `${value} end`.trim(), '--c': '1' }) &&
    Object.keys(last?.declared ?? {}).join() === '--a,--b'
  );
}

/** The same sequence in every run (mulberry32). */
function createRandom(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const upTo = (max: number) => Math.floor(next() * max);
  const pick = <T>(list: readonly T[]): T => list[upTo(list.length)];
  return {
    upTo,
    text: (max: number) => Array.from({ length: 1 + upTo(max) }, () => pick(PIECES)).join(''),
    pick,
  };
}

// prettier-ignore
const PIECES = [
  '(', ')', '[', ']', '{', '}', '(', ')', ';', '!', '"', "'", '"', "'", '\\', '/', '*', '/*', '*/', ' ', '\n',
  'url(', 'URL(', '\\75 rl(', '<!--', '#', '@', '1', 'a', ',', ':', '!important', '\\29 ', '\\"', '\\\n', 'é',
  '"x"', 'url(x)', '; --c: 2;', '/**/',
];

describe('values', () => {
  it.each(WHOLE_VALUES)('takes %j as it is', (value) => {
    expect(normalizeValue(value)).toBe(value);
    expect(isWhole(value)).toBe(true);
  });

  it.each(HOSTILE_VALUES)('refuses %j', (value) => {
    expect(normalizeValue(value)).toBeNull();
    expect(isWhole(value)).toBe(false);
  });

  it.each(AMBIGUOUS_VALUES)('refuses the ambiguous %j', (value) => {
    expect(normalizeValue(value)).toBeNull();
    expect(isWhole(value)).toBe(true);
  });

  it('takes a random value only when it is whole', () => {
    const random = createRandom(1);
    const wrong: unknown[] = [];
    for (let i = 0; i < 20_000; i += 1) {
      const text = random.text(8);
      const value = normalizeValue(text);
      const isAmbiguous = /url\(|\\[^]*\(|\\\/\*|\\\n/i.test(text);
      // The browser drops comments at the start of a value, so another word stands there.
      const isTextWhole = isWhole(`1 ${text}`);
      const isRight = value === null ? isAmbiguous || !isTextWhole : isTextWhole && isWhole(value);
      if (!isRight) wrong.push({ text, value });
    }
    expect(wrong).toEqual([]);
  });
});

describe('files', () => {
  it('changes exactly the requested value of a random file', () => {
    const random = createRandom(2);
    const wrong: unknown[] = [];
    let count = 0;
    for (let i = 0; i < 20_000; i += 1) {
      const declarations = Array.from(
        { length: 1 + random.upTo(5) },
        () =>
          `${random.pick(NAMES)}${random.pick([':', ' : ', '/**/:'])}${random.text(4)}${random.pick([';', ';', ' !important;', '\n'])}`,
      );
      const css = `:root { ${declarations.join(' ')} } ${NEXT_RULE}`;
      const before = readPage(css);
      if (!before) continue;
      for (const name of NAMES.filter((each) => before.used[each] !== '')) {
        count += 1;
        const { updated } = applyTokenOverrides(css, { [name]: 'new' });
        const expected = { ...before.used, [name]: 'new' };
        if (JSON.stringify(readPage(updated)?.used) !== JSON.stringify(expected)) {
          wrong.push({ css, name, updated });
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(count).toBeGreaterThan(3_000);
  });
});
