// @vitest-environment jsdom
// Each color cluster starts from its own scheme or its palette items, and saves its colors per
// scheme of its own.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { __resetInstanceBindingsForTests } from '../index';
import {
  __resetPanelConfigForTests,
  configurePanel,
  storageKey_snapshot,
  storageKey_stateV3,
} from '../config/panel-config';
import type { ColorScheme } from '../config/color-schemes';
import { freshTweakState, getStorageKeyV4, type PersistedEnvelopeV4 } from '../state/tweak-state';
import type { ColorClusterExtras, TabConfig, TierItem } from '../tokens/tier-model';
import { deserialize, SCHEMA_V1, serialize } from '../utils/design-token-serde';
import { FIXTURE_PANEL_CONFIG, FIXTURE_TABS, flushEffects, switchTheme } from './_test-helpers';

/** Every scheme has 16 entries, no matter how many slots the cluster has. */
const scheme = (...colors: string[]): ColorScheme => ({
  background: 0,
  foreground: 1,
  cursor: 1,
  selectionBg: 0,
  selectionFg: 1,
  palette: Array.from({ length: 16 }, (_, i) => colors[i] ?? '#777777') as ColorScheme['palette'],
  shikiTheme: 'github-dark',
});

/** The scheme names `<name> Light` and `<name> Dark`, switched by the `data-theme` of the page. */
const pair = (name: string, light: ColorScheme, dark: ColorScheme) => ({
  colorSchemes: { [`${name} Light`]: light, [`${name} Dark`]: dark },
  panelSettings: {
    colorScheme: `${name} Light`,
    colorMode: {
      defaultMode: 'light' as const,
      lightScheme: `${name} Light`,
      darkScheme: `${name} Dark`,
    },
  },
});

const only = (name: string, colors: ColorScheme) => ({
  colorSchemes: { [name]: colors },
  panelSettings: { colorScheme: name, colorMode: false as const },
});

type PaletteItem = Pick<TierItem, 'default' | 'modes'>;

function clusterTab(
  id: 'color' | 'color-secondary',
  items: readonly (string | PaletteItem)[],
  extras: Partial<ColorClusterExtras> = {},
): TabConfig {
  const prefix = id === 'color' ? 'm' : 's';
  return {
    id,
    label: id,
    colorExtras: {
      id: prefix,
      baseRoles: { background: `--${prefix}-bg` },
      baseDefaults: { background: 0, foreground: 1 },
      defaultShikiTheme: 'dracula',
      colorSchemes: {},
      panelSettings: { colorScheme: '', colorMode: false },
      ...extras,
    },
    tiers: [
      {
        id: 'palette',
        label: 'Palette',
        items: items.map((item, i) => ({
          ...(typeof item === 'string' ? { default: item } : item),
          id: `${prefix}${i}`,
          cssVar: `--${prefix}${i}`,
          label: `${prefix}${i}`,
          type: { kind: 'color' as const },
        })),
      },
    ],
  };
}

const MAIN = ['#101010', '#202020'];
const ACCENT = ['#300000', '#310000', '#320000', '#330000'];
const ACCENT_PAIR = pair('Accent', scheme('#a00000', '#a10000'), scheme('#d00000', '#d10000'));

const config = (...colorTabs: TabConfig[]) => ({
  ...FIXTURE_PANEL_CONFIG,
  tabs: [...FIXTURE_TABS.filter((tab) => tab.id !== 'color'), ...colorTabs],
});
const key = getStorageKeyV4(FIXTURE_PANEL_CONFIG);

/** Open the panel as on a fresh page load. Only what is saved is left of an earlier one. */
async function open(...colorTabs: TabConfig[]) {
  unload();
  configurePanel(config(...colorTabs)).open();
  await flushEffects();
}

function unload() {
  __resetInstanceBindingsForTests();
  __resetPanelConfigForTests();
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('style');
}

function reset() {
  unload();
  document.documentElement.setAttribute('data-theme', 'light');
  localStorage.clear();
}

const save = (envelope: object) =>
  localStorage.setItem(key, JSON.stringify({ spacing: {}, typography: {}, size: {}, ...envelope }));
const saved = () => JSON.parse(localStorage.getItem(key) ?? 'null') as PersistedEnvelopeV4 | null;
/** The first saved palette color of each scheme of the secondary cluster. */
const savedAccents = () =>
  Object.fromEntries(
    Object.entries(saved()?.secondary ?? {}).map(([name, slot]) => [name, slot.palette[0]]),
  );

/** The colors set on the page, `''` where it shows the ones of the stylesheet. */
const painted = (...names: string[]) =>
  names.map((name) => document.documentElement.style.getPropertyValue(`--${name}`));
/** The color that the panel shows for a palette slot. */
const shown = (name: string) =>
  document
    .querySelector(`.tokenpanel-color-swatch-button[aria-label^="--${name}:"]`)
    ?.getAttribute('aria-label')
    ?.replace(/^.*: /, '');
const changes = () => document.querySelector('.tokenpanel-changed-summary')?.textContent;

async function press(selector: string) {
  const el = document.querySelector<HTMLElement>(selector);
  expect(el, selector).not.toBeNull();
  el!.click();
  await flushEffects();
}

async function type(label: string, value: string) {
  const input = document.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await flushEffects();
}
const editSpacing = (value = '30px') => type('--zd-spacing-hgap-md value', value);

async function editColor(name: string, value: string) {
  const swatch = `.tokenpanel-color-swatch-button[aria-label^="--${name}:"]`;
  await press(swatch);
  await type('Hex color value', value);
  await press(swatch);
}

beforeEach(reset);
afterEach(reset);

describe('the colors that a cluster starts with', () => {
  it('are those of its own scheme', async () => {
    await open(
      clusterTab('color', MAIN, only('Main', scheme('#110000', '#120000'))),
      clusterTab('color-secondary', ACCENT, only('Accent', scheme('#a00000', '#a10000'))),
    );
    expect(painted('m0', 's0')).toEqual(['', '']);
    expect([shown('m0'), shown('s0')]).toEqual(['#110000', '#a00000']);

    // The first edit on any tab paints every color.
    await editSpacing();
    expect(painted('m0', 'm1', 'm-bg')).toEqual(['#110000', '#120000', '#110000']);
    expect(painted('s0', 's1', 's2', 's3')).toEqual(['#a00000', '#a10000', '#777777', '#777777']);
    expect(painted('s-bg')).toEqual(['#a00000']);
    expect(changes()).toMatch(/^1 token changed/);
  });

  it('are the light/dark pair or the default of its palette items when it has no scheme', async () => {
    const items = [
      '#300000',
      'oklch(0.7 0.3 150)',
      { default: '#330000', modes: { light: '#340000', dark: '#350000' } },
      '',
    ];
    await open(clusterTab('color', items), clusterTab('color-secondary', items));
    await editSpacing();
    const colors = ['#300000', 'oklch(0.7 0.3 150)', 'light-dark(#340000, #350000)'];
    // The last slot has neither, so it gets the last color of the gray ramp.
    expect(painted('m0', 'm1', 'm2', 'm3')).toEqual([...colors, '#ffffff']);
    expect(painted('s0', 's1', 's2', 's3')).toEqual([...colors, '#ffffff']);
    expect(changes()).toMatch(/^1 token changed/);
  });

  it('do not warn about the scheme of a cluster that has only semantic colors', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const palette = clusterTab('color-secondary', ['#300000'], ACCENT_PAIR);
    const semantic = { ...palette, tiers: [{ ...palette.tiers[0], semantic: true as const }] };
    await open(clusterTab('color', MAIN), semantic);
    await editSpacing();
    await switchTheme('dark');
    expect(warn.mock.calls).toEqual([]);
    expect(saved()?.secondary?.['Accent Light'].palette).toEqual([]);
    warn.mockRestore();
  });
});

describe('a palette tier with more items than its scheme has entries', () => {
  const tier = (size: number) => {
    const items = Array.from({ length: size }, (_, i) => `#0000${i + 10}`);
    return clusterTab('color', items, only('Main', scheme('#110000')));
  };
  /** What 0.11.x saved for it: the entries of the scheme, with an edit of the first one. */
  const oldState = {
    color: { ...oldSlot(''), palette: ['#abcdef', ...scheme().palette.slice(1)] },
    spacing: {},
    typography: {},
    size: {},
  };
  const ends = (size: number) => [shown('m0'), shown('m16'), shown(`m${size - 1}`)];

  it('shows every item, and keeps an edit through a reload', async () => {
    await open(tier(18));
    expect(ends(18)).toEqual(['#110000', '#000026', '#000027']);
    await editColor('m17', '#abcdef');
    await open(tier(18));
    expect(ends(18)).toEqual(['#110000', '#000026', '#abcdef']);
  });

  it('keeps the saved colors when the host adds or removes items', async () => {
    await open(tier(16));
    await editColor('m0', '#abcdef');
    await open(tier(18));
    expect(ends(18)).toEqual(['#abcdef', '#000026', '#000027']);
    await editColor('m16', '#fedcba');
    await open(tier(17));
    expect(ends(17)).toEqual(['#abcdef', '#fedcba', '#fedcba']);
  });

  it('keeps the colors of a state of the v3 format', async () => {
    localStorage.setItem(storageKey_stateV3(FIXTURE_PANEL_CONFIG), JSON.stringify(oldState));
    await open(tier(18));
    expect(ends(18)).toEqual(['#abcdef', '#000026', '#000027']);
  });

  it('keeps the colors of a snapshot of 0.11.x', async () => {
    saveSnapshotA({ state: oldState, identity: 'Main' });
    await open(tier(18));
    await press('[aria-label="History rail"]');
    await press('[aria-label="Compare snapshot A"]');
    expect(ends(18)).toEqual(['#abcdef', '#000026', '#000027']);
    await open(tier(18));
    expect(ends(18)).toEqual(['#abcdef', '#000026', '#000027']);
  });

  it('takes the palette of a v1 JSON file', () => {
    const cfg = config(tier(18));
    const file = { $schema: SCHEMA_V1, color: { palette: oldState.color.palette } };
    const { state, warnings } = deserialize(
      file,
      { colorDefaults: freshTweakState(cfg).color },
      cfg,
    );
    expect(warnings).toEqual([]);
    expect(state.color.palette).toEqual([...oldState.color.palette, '#000026', '#000027']);
  });
});

it('a palette default that only the page can resolve survives a JSON export and import', () => {
  const cfg = config(clusterTab('color', ['var(--brand)', '#202020']));
  const { color, ...rest } = freshTweakState(cfg);
  const file = serialize({ color, ...rest }, { includeDefaults: true }, cfg);
  const { state } = deserialize(file, { colorDefaults: color }, cfg);
  expect(state.color.palette).toEqual(['var(--brand)', '#202020']);
});

describe('a secondary cluster with fewer slots than its scheme has entries', () => {
  it('keeps an edit through a reload', async () => {
    const tabs = [
      clusterTab('color', MAIN),
      clusterTab('color-secondary', ACCENT, only('Accent', scheme('#a00000', '#a10000'))),
    ];
    await open(...tabs);
    await editColor('s1', '#abcdef');
    expect(saved()?.secondary?.Accent.palette).toEqual([
      '#a00000',
      '#abcdef',
      '#777777',
      '#777777',
    ]);

    await open(...tabs);
    expect(painted('s0', 's1')).toEqual(['#a00000', '#abcdef']);
    expect(changes()).toMatch(/^1 token changed/);
  });
});

describe.each([
  ['a primary cluster without one', clusterTab('color', MAIN), { light: '', dark: '' }],
  [
    'a primary cluster with its own',
    clusterTab('color', MAIN, pair('Main', scheme('#110000'), scheme('#220000'))),
    { light: 'Main Light', dark: 'Main Dark' },
  ],
])('a light/dark pair on the secondary cluster, next to %s', (_name, primary, primarySchemes) => {
  const tabs = [primary, clusterTab('color-secondary', ACCENT, ACCENT_PAIR)];

  it('switches the secondary colors with the theme', async () => {
    await open(...tabs);
    expect(shown('s0')).toBe('#a00000');
    await switchTheme('dark');
    expect([shown('s0'), ...painted('s0')]).toEqual(['#d00000', '']);
    expect(changes()).toMatch(/^No changes/);

    await editSpacing();
    expect(painted('s0', 's1')).toEqual(['#d00000', '#d10000']);
    expect(Object.keys(saved()!.secondary!)).toEqual(['Accent Dark']);
    expect(Object.keys(saved()!.color)).toEqual([primarySchemes.dark]);
  });

  it('saves an edit for the scheme it was made in', async () => {
    await open(...tabs);
    await editColor('s0', '#abcdef');
    await switchTheme('dark');
    expect([shown('s0'), ...painted('s0')]).toEqual(['#d00000', '']);
    await editColor('s0', '#fedcba');
    expect(savedAccents()).toEqual({ 'Accent Light': '#abcdef', 'Accent Dark': '#fedcba' });

    await switchTheme('light');
    expect(painted('s0')).toEqual(['#abcdef']);
    await open(...tabs);
    expect(painted('s0')).toEqual(['#abcdef']);
  });

  it('reverts a color to the scheme that is active now', async () => {
    await open(...tabs);
    await switchTheme('dark');
    await editColor('s0', '#fedcba');
    expect(changes()).toMatch(/^1 token changed/);
    await press('[aria-label="Revert --s0"]');
    expect(painted('s0')).toEqual(['#d00000']);
    expect(changes()).toMatch(/^No changes/);
  });

  it('undoes an edit only in the scheme it was made in', async () => {
    await open(...tabs);
    await press('[aria-label="History rail"]');
    await editColor('s0', '#abcdef');
    await switchTheme('dark');
    await press('[aria-label="Undo"]');
    expect(shown('s0')).toBe('#d00000');
    expect(savedAccents()).toMatchObject({ 'Accent Light': '#abcdef' });
    expect(document.body.textContent).toContain('inactive identity "Accent Light"');

    await switchTheme('light');
    await press('[aria-label="Redo"]');
    await press('[aria-label="Undo"]');
    expect(savedAccents()).toMatchObject({ 'Accent Light': '#a00000' });
  });

  it('keeps the colors of the other scheme on Revert all, and Undo brings the removed ones back', async () => {
    await open(...tabs);
    await editColor('s0', '#abcdef');
    await switchTheme('dark');
    await editColor('s0', '#fedcba');
    await press('.tokenpanel-changed-revert-all');
    expect(savedAccents()).toEqual({ 'Accent Light': '#abcdef' });
    expect(painted('s0')).toEqual(['']);

    await switchTheme('light');
    await press('[aria-label="Undo"]');
    expect(savedAccents()).toEqual({ 'Accent Light': '#abcdef', 'Accent Dark': '#fedcba' });
    expect(painted('s0')).toEqual(['#abcdef']);
    await switchTheme('dark');
    expect(painted('s0')).toEqual(['#fedcba']);
  });

  it('restores the secondary colors of a snapshot only in the scheme it was taken in', async () => {
    await open(...tabs);
    await editColor('s0', '#abcdef');
    await press('[aria-label="History rail"]');
    await press('[aria-label="Save snapshot A"]');
    await editColor('s0', '#999999');
    await press('[aria-label="Compare snapshot A"]');
    expect(shown('s0')).toBe('#abcdef');

    await switchTheme('dark');
    await press('[aria-label="Compare snapshot A"]');
    expect(shown('s0')).toBe('#d00000');
    expect(document.body.textContent).toContain('color state was kept from');
  });

  it('loads what 0.11.x saved under the name of the primary scheme', async () => {
    const { light, dark } = primarySchemes;
    save({ color: {}, secondary: { [light]: oldSlot('#abcdef'), [dark]: oldSlot('#fedcba') } });
    await open(...tabs);
    // Without a light/dark pair on the primary, both themes had the same slot.
    const edited = light === dark ? '#fedcba' : '#abcdef';
    expect(painted('m0', 's0', 's1', 's2', 's3')).toEqual([
      '',
      '#a00000',
      '#a10000',
      edited,
      '#777777',
    ]);
    expect(changes()).toMatch(/^1 token changed/);

    await switchTheme('dark');
    expect(painted('m0', 's0', 's1', 's2', 's3')).toEqual([
      '',
      '#d00000',
      '#d10000',
      '#fedcba',
      '#777777',
    ]);
    await editSpacing();
    expect(Object.keys(saved()!.secondary!).sort()).toEqual(['Accent Dark', 'Accent Light']);
  });

  it('loads that also after a page without the secondary cluster has saved', async () => {
    const { light, dark } = primarySchemes;
    save({ color: {}, secondary: { [light]: oldSlot('#abcdef'), [dark]: oldSlot('#fedcba') } });
    await open(primary);
    await editSpacing();
    await press('.tokenpanel-changed-revert-all');
    await editSpacing();
    await press('[data-zdtp-action="reset"]');
    await editSpacing();
    await press('[aria-label="History rail"]');
    await press('[aria-label="Undo"]');
    await press('[aria-label="Undo"]');
    await switchTheme('dark');
    await editSpacing('31px');

    await open(...tabs);
    expect(painted('s0', 's2')).toEqual(['#d00000', '#fedcba']);
    await switchTheme('light');
    expect(painted('s0', 's2')).toEqual(['#a00000', light === dark ? '#fedcba' : '#abcdef']);
  });
});

/** Keep a snapshot from before the page load. */
function saveSnapshotA(snapshot: object) {
  const key = storageKey_snapshot(FIXTURE_PANEL_CONFIG, 'a');
  localStorage.setItem(key, JSON.stringify({ savedAt: 1, edits: 1, ...snapshot }));
}

/** A slot of a cluster with four colors in 0.11.x, which started it from a gray ramp. */
function oldSlot(thirdColor: string) {
  return {
    palette: ['#000000', '#555555', thirdColor, '#ffffff'],
    background: 0,
    foreground: 1,
    cursor: 0,
    selectionBg: 0,
    selectionFg: 0,
    semanticMappings: {},
    shikiTheme: 'dracula',
  };
}

describe('the gray ramp that 0.11.x saved', () => {
  const primary = clusterTab('color', ['#110000', '#120000', '#130000', '#140000']);
  const tabs = [primary, clusterTab('color-secondary', ACCENT)];
  const withPair = [primary, clusterTab('color-secondary', ACCENT, ACCENT_PAIR)];
  const oldState = {
    color: oldSlot('#abcdef'),
    secondary: oldSlot('#fedcba'),
    spacing: {},
    typography: {},
    size: {},
  };

  it('gives way to the colors of the palette items', async () => {
    save({ color: { '': oldSlot('#abcdef') }, secondary: { '': oldSlot('#fedcba') } });
    await open(...tabs);
    expect(painted('m0', 'm1', 'm2', 'm3')).toEqual(['#110000', '#120000', '#abcdef', '#140000']);
    expect(painted('s0', 's1', 's2', 's3')).toEqual(['#300000', '#310000', '#fedcba', '#330000']);
    expect(changes()).toMatch(/^2 tokens changed/);
  });

  it('is not confused with a black that the user picks now', async () => {
    save({ color: { '': oldSlot('#abcdef') }, secondary: { '': oldSlot('#fedcba') } });
    await open(...tabs);
    await editColor('m0', '#000000');
    await editColor('s0', '#000000');
    await open(...tabs);
    expect(painted('m0', 'm1', 's0', 's1')).toEqual(['#000000', '#120000', '#000000', '#310000']);
  });

  it('is not confused with one on a page without the secondary cluster either', async () => {
    save({ color: { '': oldSlot('#abcdef') }, secondary: { '': oldSlot('#fedcba') } });
    await open(primary);
    await editColor('m0', '#000000');
    await open(...tabs);
    expect(painted('m0', 'm1', 's0', 's2')).toEqual(['#000000', '#120000', '#300000', '#fedcba']);
  });

  it('gives way in a state of the v3 format too', async () => {
    localStorage.setItem(storageKey_stateV3(FIXTURE_PANEL_CONFIG), JSON.stringify(oldState));
    await open(...withPair);
    expect(painted('m0', 'm2', 's0', 's2')).toEqual(['#110000', '#abcdef', '#a00000', '#fedcba']);
    await switchTheme('dark');
    expect(painted('m0', 'm2', 's0', 's2')).toEqual(['#110000', '#abcdef', '#d00000', '#fedcba']);
  });

  it('gives way in a snapshot too', async () => {
    saveSnapshotA({ state: oldState, identity: '' });
    await open(...withPair);
    await press('[aria-label="History rail"]');
    await press('[aria-label="Compare snapshot A"]');
    expect(painted('m0', 'm2', 's0', 's2')).toEqual(['#110000', '#abcdef', '#a00000', '#fedcba']);
    await switchTheme('dark');
    await press('[aria-label="Compare snapshot A"]');
    expect(painted('m0', 'm2', 's0', 's2')).toEqual(['#110000', '#abcdef', '#d00000', '#fedcba']);
  });
});

it('edits the colors of a secondary cluster that nothing was saved for yet', async () => {
  save({ color: { '': { ...oldSlot('#abcdef'), palette: ['#abcdef', '#202020'] } } });
  const tabs = [clusterTab('color', MAIN), clusterTab('color-secondary', ACCENT)];
  await open(...tabs);
  expect(painted('m0', 's0')).toEqual(['#abcdef', '']);
  expect(shown('s1')).toBe('#310000');

  await editColor('s1', '#fedcba');
  await open(...tabs);
  expect(painted('m0', 's0', 's1')).toEqual(['#abcdef', '#300000', '#fedcba']);
});
