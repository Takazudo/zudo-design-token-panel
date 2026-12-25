// @vitest-environment jsdom
// The Color tab shows the secondary color cluster too, so what the tab counts, finds and resets
// includes it, and the cluster has no tab of its own.
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import { __resetInstanceBindingsForTests } from '../index';
import {
  __resetPanelConfigForTests,
  configurePanel,
  type PanelConfig,
} from '../config/panel-config';
import { getStorageKeyV4, type PersistedEnvelopeV4 } from '../state/tweak-state';
import type { TabConfig } from '../tokens/tier-model';
import { FIXTURE_PANEL_CONFIG, FIXTURE_TABS, flushEffects } from './_test-helpers';

const SECONDARY: TabConfig = {
  id: 'color-secondary',
  label: 'Second',
  colorExtras: {
    id: 's',
    label: 'Second cluster',
    baseRoles: {},
    baseDefaults: { background: 0, foreground: 1 },
    defaultShikiTheme: 'dracula',
    colorSchemes: {},
    panelSettings: { colorScheme: '', colorMode: false },
  },
  tiers: [
    {
      id: 'palette',
      label: 'Second palette',
      items: ['#101010', '#202020', '#303030'].map((color, i) => ({
        id: `s${i}`,
        cssVar: `--s${i}`,
        label: `s${i}`,
        default: color,
        type: { kind: 'color' as const },
      })),
    },
    {
      id: 'semantic',
      label: 'Second semantic',
      referencesTier: 'palette',
      items: [
        { id: 'link', cssVar: '--s-link', label: 'Link', default: 's1', type: { kind: 'color' } },
      ],
    },
  ],
};

function reset() {
  __resetInstanceBindingsForTests();
  __resetPanelConfigForTests();
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('style');
  localStorage.clear();
}

async function open(tabs: readonly TabConfig[] = [...FIXTURE_TABS, SECONDARY]) {
  const config: PanelConfig = { ...FIXTURE_PANEL_CONFIG, tabs };
  configurePanel(config).open();
  await flushEffects();
}

async function press(selector: string) {
  const el = document.querySelector<HTMLElement>(selector);
  expect(el, selector).not.toBeNull();
  el!.click();
  await flushEffects();
}

async function type(selector: string, value: string) {
  const input = document.querySelector<HTMLInputElement>(selector)!;
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await flushEffects();
}

/** Point the semantic token `--s-link` of the secondary cluster at `--s2`. */
async function changeLink() {
  await press('.tokenpanel-palette-trigger[aria-label^="--s-link"]');
  await press('[role="option"][aria-label^="--s2:"]');
}

async function runCommand(label: string) {
  document.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }),
  );
  await flushEffects();
  const item = [...document.querySelectorAll<HTMLElement>('.tokenpanel-command-palette-item')].find(
    (el) => el.textContent?.startsWith(label),
  );
  expect(item, label).toBeDefined();
  item!.click();
  await flushEffects();
}

const tabs = () => [...document.querySelectorAll('[role="tab"]')].map((el) => el.textContent);
const selectedTab = () => document.querySelector('[role="tab"][aria-selected="true"]')?.textContent;
const summary = () => document.querySelector('.tokenpanel-changed-summary')?.textContent;
const link = () => document.documentElement.style.getPropertyValue('--s-link');
const saved = () =>
  JSON.parse(
    localStorage.getItem(getStorageKeyV4(FIXTURE_PANEL_CONFIG)) ?? 'null',
  ) as PersistedEnvelopeV4 | null;

beforeEach(() => {
  reset();
  // jsdom has no layout
  (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView ??= () => {};
});
afterEach(reset);

describe('the secondary cluster in the Color tab', () => {
  it('is counted there', async () => {
    await open();
    await press('[role="tab"][id$="-color"]');
    await changeLink();
    expect(link()).toBe('#303030');
    expect(tabs()).toEqual(['Inspect', 'Spacing', 'Font', 'Size', 'Color1']);
    expect(summary()).toBe('1 token changed across 1 tab');
    expect(document.querySelector('.tokenpanel-changed-only-toggle')?.textContent).toBe(
      'Changed only (1)',
    );

    // A second change, in the primary cluster, is on the same tab.
    await press('.tokenpanel-palette-trigger[aria-label^="--fixture-semantic-accent"]');
    await press('[role="option"][aria-label^="--fixture-p3:"]');
    expect(tabs().at(-1)).toBe('Color2');
    expect(summary()).toBe('2 tokens changed across 1 tab');
  });

  it('goes back to its defaults with "Reset Color"', async () => {
    await open();
    await changeLink();
    await runCommand('Reset Color');
    expect(link()).not.toBe('#303030');
    expect(Object.values(saved()?.secondary ?? {}).map((slot) => slot.semanticMappings)).toEqual([
      { link: 1 },
    ]);
    expect(summary()).toBe('No changes — page is at manifest defaults');

    await press('[aria-label="Undo"]');
    expect(link()).toBe('#303030');
  });

  it.each([
    ['with', [...FIXTURE_TABS, SECONDARY]],
    ['without', FIXTURE_TABS],
  ])('%s one, "Reset Color" at the defaults is no step in the history', async (_, tabs) => {
    const saved = { color: {}, spacing: { 'hsp-md': '24px' }, typography: {}, size: {} };
    localStorage.setItem(getStorageKeyV4(FIXTURE_PANEL_CONFIG), JSON.stringify(saved));
    await open(tabs);
    await runCommand('Reset Color');
    expect(document.querySelector('[aria-label="Undo"]')?.getAttribute('aria-disabled')).toBe(
      'true',
    );
  });

  it('is found there by the search', async () => {
    await open();
    await type('.tokenpanel-search-input', '--s-link');
    expect(document.querySelector('[data-testid="tokenpanel-search-matchbar"]')?.textContent).toBe(
      '0 of 2 in Spacing· also inColor 1',
    );
    await press('.tokenpanel-search-chip');
    expect(selectedTab()).toBe('Color');
    expect(document.querySelector('[data-testid="tokenpanel-search-matchbar"]')?.textContent).toBe(
      '1 of 23 in Color',
    );
  });

  it('is never the tab that the panel opens with', async () => {
    await open([SECONDARY, ...FIXTURE_TABS]);
    expect(tabs()).toEqual(['Inspect', 'Spacing', 'Font', 'Size', 'Color']);
    expect(selectedTab()).toBe('Spacing');
  });
});
