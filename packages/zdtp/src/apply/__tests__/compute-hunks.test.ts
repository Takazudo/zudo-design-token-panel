import { describe, expect, it } from 'vite-plus/test';
import { computeHunks } from '../compute-hunks';

describe('computeHunks', () => {
  it('returns the declaration line before and after, with context from the proposed file', () => {
    const before = ':root {\n  --x-color: red;\n  --x-space: 1rem;\n}';
    const after = ':root {\n  --x-color: blue;\n  --x-space: 1rem;\n}';

    expect(computeHunks(before, after, ['--x-color'])).toEqual([
      {
        cssVar: '--x-color',
        line: 2,
        before: '  --x-color: red;',
        after: '  --x-color: blue;',
        context: { before: [':root {'], after: ['  --x-space: 1rem;'] },
      },
    ]);
  });

  it('counts lines in the proposed file when an earlier replacement adds one', () => {
    const before = ':root {\n  --x-color: red;\n  --x-space: 1rem;\n}';
    const after =
      ':root {\n  --x-color: color-mix(\n    in oklch, red, blue);\n  --x-space: 2rem;\n}';

    const hunks = computeHunks(before, after, ['--x-color', '--x-space']);
    expect(hunks.map(({ cssVar, line }) => ({ cssVar, line }))).toEqual([
      { cssVar: '--x-color', line: 2 },
      { cssVar: '--x-space', line: 4 },
    ]);
    expect(hunks[1].context.before).toEqual(['    in oklch, red, blue);']);
  });

  it('shows a value over several lines whole, and the lines around it', () => {
    const file = (x: string) => `:root {\n  --a: 1;\n  --x: ${x};\n  --b: 2;\n}`;

    expect(computeHunks(file('"a",\n    "b"'), file('"c"'), ['--x'])).toEqual([
      {
        cssVar: '--x',
        line: 3,
        before: '  --x: "a",\n    "b";',
        after: '  --x: "c";',
        context: { before: ['  --a: 1;'], after: ['  --b: 2;'] },
      },
    ]);
    expect(computeHunks(file('\n    1px'), file('\n    2px'), ['--x'])[0]).toMatchObject({
      after: '  --x: \n    2px;',
      context: { before: ['  --a: 1;'], after: ['  --b: 2;'] },
    });
  });

  it('shows the declaration that Apply rewrites when a name is declared twice', () => {
    const file = (x: string) => `:root {\n  &.dark { --x: 0; }\n  --x: 1;\n  --x: ${x};\n}`;

    expect(computeHunks(file('2'), file('3'), ['--x'])[0]).toMatchObject({
      line: 4,
      before: '  --x: 2;',
      after: '  --x: 3;',
    });
  });

  it('returns one hunk per cssVar when declarations share a line', () => {
    const before = ':root { --x-a: 1px; --x-b: 2px; }';
    const after = ':root { --x-a: 3px; --x-b: 4px; }';

    const hunks = computeHunks(before, after, ['--x-a', '--x-b']);
    expect(hunks).toHaveLength(2);
    expect(hunks.map((hunk) => hunk.cssVar)).toEqual(['--x-a', '--x-b']);
    expect(hunks.map((hunk) => hunk.line)).toEqual([1, 1]);
  });

  it('ignores commented-out declarations when locating the live hunk', () => {
    const before = ':root {\n  /* --x-color: fake; */\n  --x-color: red;\n}';
    const after = ':root {\n  /* --x-color: fake; */\n  --x-color: blue;\n}';

    expect(computeHunks(before, after, ['--x-color'])[0]).toEqual(
      expect.objectContaining({
        line: 3,
        before: '  --x-color: red;',
        after: '  --x-color: blue;',
      }),
    );
  });
});
