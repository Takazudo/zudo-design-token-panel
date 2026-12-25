/** Each is one whole value, so Apply writes it as it is. */
export const WHOLE_VALUES: readonly string[] = [
  '#ff0000',
  'clamp(1rem, 2vw + 1rem, 3rem)',
  '"Noto Sans", system-ui',
  '"\\201C"',
  '"it\'s; } fine /* here"',
  "'\\\\'",
  'url("data:image/svg+xml;utf8,<svg/>")',
  'url(data:image/png;base64,iVBORw0KGgo=)',
  'url( a\\)b.png )',
  'var(--spacing-1\\.5)',
  '1px /* ; } */ solid',
  '{ a: b; c: d }',
  '[full-start] 1fr [full-end]',
  '(a; b ! c)',
  '1 */ 2',
  '#url(a b) @url(a b)',
  '<!-- -->',
  '',
];

/** Each would change what stands after it in the file, or isn't a value at all. */
export const HOSTILE_VALUES: readonly string[] = [
  'red;',
  'red; --evil: 1',
  'red }',
  'red } html { --evil: 1',
  'red\n}\nhtml { --evil: 1',
  'red !important',
  '! important',
  'red /*',
  '/*',
  '"red',
  "'red",
  '"red\\"',
  '"red\'',
  'red\\',
  '(red',
  '[red',
  '{ red',
  'red)',
  'red]',
  '([red)]',
  'url(red',
  'url("red"',
  'url(re"d)',
  'url(re d)',
  'url(re(d)',
  // No comment starts in an unquoted URL.
  'url(/*); --evil: 1; /**/)',
  'URL(/*); --evil: 1; /**/)',
  '\\75rl(/*); --evil: 1; /**/)',
  '\\000075 rl(/*); --evil: 1; /**/)',
  '(<!--url(/*)); --evil: 1; /**/))',
];

/** One whole value for the browser. Tailwind reads the first two differently, PostCSS the others. */
export const AMBIGUOUS_VALUES: readonly string[] = ['url({)', '.url([)', '\\url(/*)', '\\/*'];
