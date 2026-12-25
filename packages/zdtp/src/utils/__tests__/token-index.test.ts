import { describe, expect, it } from 'vite-plus/test';
import type { PanelConfig } from '../../config/panel-config';
import { EXAMPLE_PANEL_CONFIG } from '../../__tests__/_example-ramp-native-tier2';
import { FIXTURE_PANEL_CONFIG, FIXTURE_TABS } from '../../__tests__/_test-helpers';
import type { ColorClusterExtras, TabConfig } from '../../tokens/tier-model';
import { buildTokenIndex } from '../token-index';

describe('buildTokenIndex', () => {
  it('indexes the standard manifest in tab order without double-indexing color tiers', () => {
    const index = buildTokenIndex(FIXTURE_PANEL_CONFIG);
    expect(index.entries.slice(0, 4).map((entry) => entry.address.tabId)).toEqual([
      'spacing',
      'spacing',
      'font',
      'size',
    ]);
    expect(index.entries).toHaveLength(23);
    expect(index.entries.filter((entry) => entry.source === 'palette-slot')).toHaveLength(16);
    expect(index.entries.filter((entry) => entry.source === 'semantic')).toHaveLength(3);
    expect(index.entries.find((entry) => entry.address.itemId === 'fixture-p6')).toMatchObject({
      cssVar: '--fixture-p6',
      source: 'palette-slot',
    });
  });

  it('indexes ramp-native semantic defaults once while ordinary palette ramps remain items', () => {
    const index = buildTokenIndex(EXAMPLE_PANEL_CONFIG);
    expect(index.entries).toHaveLength(11);
    expect(
      index.entries
        .filter((entry) => entry.address.tabId === 'palette')
        .every((entry) => entry.source === 'item'),
    ).toBe(true);
    expect(index.entry({ tabId: 'color', tierId: 'semantic', itemId: 'brand' })).toMatchObject({
      source: 'semantic',
      default: { ref: { tab: 'palette', tier: 'accent', item: 'accent-1' } },
    });
  });

  it('returns every stable address for a duplicate cssVar without collapsing entries', () => {
    const cfg: PanelConfig = {
      ...FIXTURE_PANEL_CONFIG,
      tabs: [
        {
          id: 'one',
          label: 'One',
          tiers: [
            {
              id: 'raw',
              label: 'Raw',
              items: [
                {
                  id: 'a',
                  label: 'A',
                  cssVar: '--shared',
                  default: '1px',
                  type: { kind: 'length', step: 1, unit: 'px' },
                },
              ],
            },
          ],
        },
        {
          id: 'two',
          label: 'Two',
          tiers: [
            {
              id: 'raw',
              label: 'Raw',
              items: [
                {
                  id: 'b',
                  label: 'B',
                  cssVar: '--shared',
                  default: '2px',
                  type: { kind: 'length', step: 1, unit: 'px' },
                },
              ],
            },
          ],
        },
      ],
    };
    expect(buildTokenIndex(cfg).addressesForCssVar('--shared')).toEqual([
      { tabId: 'one', tierId: 'raw', itemId: 'a' },
      { tabId: 'two', tierId: 'raw', itemId: 'b' },
    ]);
  });
});

/** The fixture config with its color tab changed by `change`, and `more` tabs behind it. */
function colorConfig(change: (tab: TabConfig) => TabConfig, ...more: TabConfig[]): PanelConfig {
  return {
    ...FIXTURE_PANEL_CONFIG,
    tabs: [...FIXTURE_TABS.map((tab) => (tab.id === 'color' ? change(tab) : tab)), ...more],
  };
}

const withRoles =
  (baseRoles: ColorClusterExtras['baseRoles']) =>
  (tab: TabConfig): TabConfig => ({
    ...tab,
    colorExtras: { ...tab.colorExtras!, baseRoles },
  });

describe('the color tab of the index', () => {
  it('lists an item with a light/dark pair as semantic, also in a tier of its own', () => {
    const index = buildTokenIndex(
      colorConfig((tab) => ({
        ...tab,
        tiers: [
          ...tab.tiers,
          {
            id: 'surfaces',
            label: 'Surfaces',
            items: [
              {
                id: 'card',
                cssVar: '--card',
                label: 'Card',
                default: '#fff',
                type: { kind: 'text' },
                modes: { light: '#fff', dark: '#000' },
              },
              {
                id: 'shade',
                cssVar: '--shade',
                label: 'Shade',
                default: 'none',
                type: { kind: 'text' },
              },
            ],
          },
        ],
      })),
    );
    const entry = (itemId: string) => index.entry({ tabId: 'color', tierId: 'surfaces', itemId });
    expect(entry('card')).toMatchObject({
      source: 'semantic',
      tierLabel: 'Surfaces',
      default: { literal: { light: '#fff', dark: '#000' } },
    });
    // Without a pair the color tab doesn't show or apply it.
    expect(entry('shade')?.source).toBe('item');
  });

  it('tracks the base roles of the primary cluster behind its palette', () => {
    const secondary: TabConfig = {
      ...FIXTURE_TABS.at(-1)!,
      id: 'color-secondary',
      label: 'Second',
    };
    const index = buildTokenIndex(
      colorConfig(withRoles({ background: '--page', cursor: '--caret' }), secondary),
    );
    const roles = index.tracked.filter((entry) => entry.source === 'base-role');
    expect(
      roles.map((entry) => [entry.address.tabId, entry.address.itemId, entry.label, entry.cssVar]),
    ).toEqual([
      ['color', 'background', 'background (bg)', '--page'],
      ['color', 'foreground', 'foreground (fg)', ''],
      ['color', 'cursor', 'cursor', '--caret'],
    ]);
    const at = index.tracked.indexOf(roles[0]);
    expect(
      [index.tracked[at - 1], index.tracked[at + 3]].map((entry) => entry.address.itemId),
    ).toEqual(['fixture-p15', 'accent']);

    // They aren't items of the manifest, which search, Inspect and Apply work with.
    expect(index.tracked.filter((entry) => entry.source !== 'base-role')).toEqual(index.entries);
    expect(index.addressesForCssVar('--page')).toEqual([]);
    expect(index.entry(roles[0].address)).toBe(roles[0]);
  });

  it('tracks no base roles without a palette to select from', () => {
    expect(
      buildTokenIndex(EXAMPLE_PANEL_CONFIG).tracked.some((entry) => entry.source === 'base-role'),
    ).toBe(false);
  });
});
