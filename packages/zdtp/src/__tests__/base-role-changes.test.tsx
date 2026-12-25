// @vitest-environment jsdom
// A changed base role (background, foreground, …) is counted, copied and reverted like any token.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetInstanceBindingsForTests } from '../index';
import { __resetPanelConfigForTests, configurePanel, type PanelConfig } from '../config/panel-config';
import { getStorageKeyV4, type PersistedEnvelopeV4 } from '../state/tweak-state';
import type { ColorClusterExtras, TabConfig } from '../tokens/tier-model';
import { FIXTURE_PANEL_CONFIG, flushEffects, TWO_SCHEME_TABS } from './_test-helpers';

/** The two-scheme color tab (`--m0` … `--m15`), with semantic tokens that follow the base roles. */
function config(baseRoles: ColorClusterExtras['baseRoles']): PanelConfig {
  return {
    ...FIXTURE_PANEL_CONFIG,
    tabs: TWO_SCHEME_TABS.map((tab): TabConfig =>
      tab.colorExtras
        ? {
            ...tab,
            colorExtras: { ...tab.colorExtras, baseRoles },
            tiers: [
              ...tab.tiers,
              {
                id: 'semantic',
                label: 'Semantic',
                referencesTier: 'palette',
                items: [
                  { id: 'surface', cssVar: '--surface', label: 'Surface', default: 'bg', type: { kind: 'color' } },
                  { id: 'accent', cssVar: '--accent', label: 'Accent', default: 'm6', type: { kind: 'color' } },
                ],
              },
            ],
          }
        : tab,
    ),
  };
}

function reset() {
  __resetInstanceBindingsForTests();
  __resetPanelConfigForTests();
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('style');
  document.documentElement.removeAttribute('data-theme');
  localStorage.clear();
}

async function open(baseRoles: ColorClusterExtras['baseRoles'] = { background: '--m-bg' }) {
  document.documentElement.setAttribute('data-theme', 'light');
  configurePanel(config(baseRoles)).open();
  await flushEffects();
  await press('[role="tab"][id$="-color"]');
}

async function press(selector: string) {
  const el = document.querySelector<HTMLElement>(selector);
  expect(el, selector).not.toBeNull();
  el!.click();
  await flushEffects();
}

/** Choose palette slot `slot` in the row whose name starts with `row`. */
async function pick(row: string, slot: number) {
  await press(`.tokenpanel-palette-trigger[aria-label^="${row}"]`);
  await press(`[role="option"][aria-label^="--m${slot}:"]`);
}

const revert = (row: string) => press(`.tokenpanel-changed-revert[aria-label^="Revert ${row}"]`);
const painted = (name: string) => document.documentElement.style.getPropertyValue(name);
const saved = () =>
  (JSON.parse(localStorage.getItem(getStorageKeyV4(FIXTURE_PANEL_CONFIG)) ?? 'null') as PersistedEnvelopeV4 | null)
    ?.color.L;
const summary = () => document.querySelector('.tokenpanel-changed-summary')?.textContent;
const badge = () =>
  document.querySelector('[data-testid="tokenpanel-changed-tab-badge-color"]')?.textContent ?? '';
/** The rows of the Color tab that select a palette slot, by name. */
const rows = () =>
  [...document.querySelectorAll('.tokenpanel-palette-trigger-label')].map((el) => el.textContent);
const heading = (text: string) =>
  [...document.querySelectorAll('.tokenpanel-tab-section-heading')].some((el) => el.textContent?.endsWith(text));

const UNCHANGED = 'No changes — page is at manifest defaults';

beforeEach(reset);
afterEach(() => {
  vi.unstubAllGlobals();
  reset();
});

describe('a changed base role', () => {
  it('is counted, and Revert all takes it back', async () => {
    await open();
    await pick('foreground', 3);
    expect(saved()?.foreground).toBe(3);
    expect(summary()).toBe('1 token changed across 1 tab');
    expect(badge()).toBe('1');

    const revertAll = '.tokenpanel-changed-revert-all';
    expect(document.querySelector(revertAll)?.getAttribute('aria-disabled')).not.toBe('true');
    await press(revertAll);
    expect(saved()?.foreground ?? 15).toBe(15);
    expect(summary()).toBe(UNCHANGED);
    expect(badge()).toBe('');
  });

  it('has a revert of its own', async () => {
    await open();
    await pick('background', 3);
    expect([painted('--m-bg'), painted('--surface')]).toEqual(['#030303', '#030303']);
    // The role, and the semantic token that follows it.
    expect(summary()).toBe('2 tokens changed across 1 tab');

    await revert('background');
    expect([painted('--m-bg'), painted('--surface')]).toEqual(['#00dd00', '#00dd00']);
    expect(saved()?.background).toBe(0);
    expect(summary()).toBe(UNCHANGED);
    expect(document.querySelector('.tokenpanel-changed-revert')).toBeNull();
  });

  it('can be kept while the semantic token that follows it is reverted', async () => {
    await open();
    await pick('background', 3);
    await revert('--surface');
    expect([painted('--m-bg'), painted('--surface')]).toEqual(['#030303', '#00dd00']);
    expect(summary()).toBe('1 token changed across 1 tab');

    await revert('background');
    expect(summary()).toBe(UNCHANGED);
  });

  it('stays in view with "Changed only"', async () => {
    await open();
    await pick('foreground', 3);
    expect(rows()).toEqual(['background (bg)', 'foreground (fg)', '--surface', '--accent']);

    await press('.tokenpanel-changed-only-checkbox');
    expect(rows()).toEqual(['foreground (fg)']);
    expect(document.querySelector('.tokenpanel-changed-only-toggle')?.textContent).toBe('Changed only (1)');

    await revert('foreground');
    expect(rows()).toEqual([]);
    expect(heading('— Base')).toBe(false);
    expect(document.querySelector('[data-testid="tokenpanel-changed-empty"]')).not.toBeNull();
  });

  it('has a row for every role that the cluster gives a variable', async () => {
    await open({ cursor: '--m-cursor', selectionBg: '--m-selection' });
    expect(rows()).toEqual([
      'background (bg)', 'foreground (fg)', 'cursor', 'selection background', '--surface', '--accent',
    ]);
    await pick('cursor', 3);
    expect(painted('--m-cursor')).toBe('#030303');
    expect(summary()).toBe('1 token changed across 1 tab');

    await revert('cursor');
    expect(painted('--m-cursor')).toBe('#060606');
    expect(summary()).toBe(UNCHANGED);
  });

  it('is part of "Copy diff"', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    await open();
    await pick('background', 3);
    await pick('foreground', 4);
    await press('.tokenpanel-changed-copy');
    expect(writeText.mock.calls).toEqual([
      [
        '--m-bg: #030303;\n' +
          '/* Base role "foreground" has no CSS variable. It selects var(--m4). */\n' +
          '--surface: var(--m3);',
      ],
    ]);
  });
});
