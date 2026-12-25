import { describe, expect, it } from 'vite-plus/test';
import { buildApplyOverrides } from '../../apply/build-apply-overrides';
import { flattenApplyOverrides } from '../../apply-modal';
import { resolveColorClusterFromTab } from '../../config/cluster-config';
import { assertValidPanelConfig, type PanelConfig } from '../../config/panel-config';
import type { ColorTweakState, TweakState } from '../../state/tweak-state';
import { FIXTURE_PANEL_CONFIG } from '../../__tests__/_test-helpers';
import { serialize } from '../design-token-serde';
import { buildTokenIndex } from '../token-index';
import type { TabConfig } from '../../tokens/tier-model';
import {
  changedCounts,
  changedEntries,
  followBaseRoles,
  formatCssDeclarations,
  isChanged,
  revertEntries,
  revertEntry,
  semanticMappingsEqual,
} from '../token-diff';

const baseline: ColorTweakState = {
  palette: Array.from({ length: 16 }, (_, index) => `#${index.toString(16).padStart(6, '0')}`),
  background: 0,
  foreground: 15,
  cursor: 6,
  selectionBg: 0,
  selectionFg: 15,
  semanticMappings: { accent: 6, muted: 8, active: 14 },
  shikiTheme: 'dracula',
};

function makeState(): TweakState {
  return {
    color: {
      ...baseline,
      palette: [...baseline.palette],
      semanticMappings: { ...baseline.semanticMappings },
    },
    spacing: {},
    typography: {},
    size: {},
    tabs: {},
  };
}

describe('canonical token diff', () => {
  it('compares color entries with the supplied identity baseline and other entries with manifest defaults', () => {
    const index = buildTokenIndex(FIXTURE_PANEL_CONFIG);
    const state = makeState();
    state.color.palette[2] = '#abcdef';
    state.color.semanticMappings.accent = { literal: '#123456' };
    state.spacing['hsp-md'] = '44px';

    expect(
      changedEntries(index.entries, state, baseline).map((entry) => entry.address.itemId),
    ).toEqual(['hsp-md', 'fixture-p2', 'accent']);
    expect(changedCounts(index.entries, state, baseline)).toEqual({ spacing: 1, color: 2 });
  });

  it('formats references through the tier emitter and semantic mappings through color semantics', () => {
    const cfg = {
      ...FIXTURE_PANEL_CONFIG,
      tabs: [
        ...FIXTURE_PANEL_CONFIG.tabs,
        {
          id: 'easing',
          label: 'Easing',
          tiers: [
            {
              id: 'raw',
              label: 'Raw',
              items: [
                {
                  id: 'ease',
                  cssVar: '--ease',
                  label: 'Ease',
                  default: 'linear',
                  type: { kind: 'text' as const },
                },
              ],
            },
            {
              id: 'semantic',
              label: 'Semantic',
              referencesTier: 'raw',
              items: [
                {
                  id: 'motion',
                  cssVar: '--motion',
                  label: 'Motion',
                  default: 'ease',
                  type: { kind: 'text' as const },
                },
              ],
            },
          ],
        },
      ],
    };
    const index = buildTokenIndex(cfg);
    const state = makeState();
    state.tabs = { easing: { semantic: { motion: 'ease' } } };
    state.color.semanticMappings.accent = { literal: { light: '#fff', dark: '#000' } };
    const entries = [
      index.entry({ tabId: 'easing', tierId: 'semantic', itemId: 'motion' })!,
      index.entry({ tabId: 'color', tierId: 'semantic', itemId: 'accent' })!,
    ];
    expect(formatCssDeclarations(entries, state, cfg)).toBe(
      '--motion: var(--ease);\n--fixture-semantic-accent: light-dark(#fff, #000);',
    );
  });

  it('revert updaters delete sparse overrides and restore color baseline values', () => {
    const index = buildTokenIndex(FIXTURE_PANEL_CONFIG);
    const state = makeState();
    state.spacing['hsp-md'] = '44px';
    state.color.palette[2] = '#abcdef';
    const spacing = index.entry({ tabId: 'spacing', tierId: 'raw', itemId: 'hsp-md' })!;
    const palette = index.entry({ tabId: 'color', tierId: 'palette', itemId: 'fixture-p2' })!;
    const reverted = revertEntry(
      palette,
      baseline,
      FIXTURE_PANEL_CONFIG,
    )(revertEntry(spacing, baseline, FIXTURE_PANEL_CONFIG)(state));
    expect(reverted.spacing).toEqual({});
    expect(reverted.color.palette[2]).toBe(baseline.palette[2]);
  });

  it('uses the same changed cssVar set for UI, export, and Apply', () => {
    const colorTab = FIXTURE_PANEL_CONFIG.tabs.find((tab) => tab.id === 'color')!;
    const cluster = resolveColorClusterFromTab(colorTab, FIXTURE_PANEL_CONFIG.tabs)!;
    const index = buildTokenIndex(FIXTURE_PANEL_CONFIG);
    const exportedCssVars = (state: TweakState, colorBaseline: ColorTweakState): string[] => {
      const tabs =
        serialize(state, { colorDefaults: colorBaseline }, FIXTURE_PANEL_CONFIG).tabs ?? {};
      return Object.values(tabs)
        .flatMap((tab) => Object.values(tab).flatMap((tier) => Object.keys(tier)))
        .sort();
    };
    const assertParity = (state: TweakState, colorBaseline = baseline) => {
      const ui = changedEntries(index.entries, state, colorBaseline, FIXTURE_PANEL_CONFIG)
        .map((entry) => entry.cssVar)
        .sort();
      const exported = exportedCssVars(state, colorBaseline);
      const applied = Object.keys(
        buildApplyOverrides(state, colorBaseline, cluster, FIXTURE_PANEL_CONFIG.tabs),
      ).sort();
      expect({ exported, applied }).toEqual({ exported: ui, applied: ui });
    };

    const defaultEqual = makeState();
    defaultEqual.spacing['hsp-md'] = '40px';
    assertParity(defaultEqual);

    const empty = makeState();
    empty.spacing['hsp-md'] = '';
    assertParity(empty);

    const roleEquivalent = makeState();
    roleEquivalent.color.semanticMappings.accent = 'bg';
    const numericBaseline = {
      ...baseline,
      semanticMappings: { ...baseline.semanticMappings, accent: 0 },
    };
    expect(semanticMappingsEqual('bg', 0, roleEquivalent.color, numericBaseline)).toBe(true);
    assertParity(roleEquivalent, numericBaseline);

    const literal = makeState();
    literal.color.semanticMappings.accent = { literal: '#123456' };
    assertParity(literal);

    const ref = makeState();
    ref.color.semanticMappings.accent = { ref: { tier: 'palette', item: 'fixture-p2' } };
    assertParity(ref);

    const palette = makeState();
    palette.color.palette[2] = '#abcdef';
    assertParity(palette);
  });

  it('counts a base role, which export and Apply leave out', () => {
    const index = buildTokenIndex(FIXTURE_PANEL_CONFIG);
    const cluster = resolveColorClusterFromTab(
      FIXTURE_PANEL_CONFIG.tabs.find((tab) => tab.id === 'color')!,
    )!;
    const state = makeState();
    state.color.background = 3;

    const changed = changedEntries(index.tracked, state, baseline, FIXTURE_PANEL_CONFIG);
    expect(changed.map((entry) => entry.address.itemId)).toEqual(['background']);
    expect(changedCounts(index.tracked, state, baseline)).toEqual({ color: 1 });
    expect(serialize(state, { colorDefaults: baseline }, FIXTURE_PANEL_CONFIG).tabs ?? {}).toEqual(
      {},
    );
    expect(buildApplyOverrides(state, baseline, cluster, FIXTURE_PANEL_CONFIG.tabs)).toEqual({});

    const reverted = revertEntry(changed[0], baseline, FIXTURE_PANEL_CONFIG)(state);
    expect(reverted.color).toEqual(baseline);
  });

  it('reverts a token that follows a changed base role to its own default color', () => {
    const index = buildTokenIndex(FIXTURE_PANEL_CONFIG);
    const accent = index.entry({ tabId: 'color', tierId: 'semantic', itemId: 'accent' })!;
    const original = {
      ...baseline,
      semanticMappings: { ...baseline.semanticMappings, accent: 'bg' as const },
    };
    const state = makeState();
    state.color.semanticMappings.accent = 'bg';
    state.color.background = 3;
    expect(isChanged(accent, state, original)).toBe(true);

    const reverted = revertEntry(accent, original, FIXTURE_PANEL_CONFIG)(state);
    expect(isChanged(accent, reverted, original)).toBe(false);
    expect(reverted.color).toMatchObject({ background: 3, semanticMappings: { accent: 0 } });

    // While the role is at its default, the token keeps following it.
    state.color.background = 0;
    state.color.semanticMappings.accent = 9;
    expect(
      revertEntry(accent, original, FIXTURE_PANEL_CONFIG)(state).color.semanticMappings.accent,
    ).toBe('bg');

    // Apply writes the token itself and takes the role back separately.
    state.color.background = 3;
    expect(
      revertEntries([accent], original, FIXTURE_PANEL_CONFIG)(state).color.semanticMappings.accent,
    ).toBe('bg');
  });

  it('lets tokens follow a base role again when it is back at its default', () => {
    const original = {
      ...baseline,
      semanticMappings: { surface: 'bg', text: 'fg', accent: 6 } as const,
    };
    const at = (background: number, semanticMappings: ColorTweakState['semanticMappings']) => ({
      ...original,
      background,
      semanticMappings,
    });
    const pinned = { surface: 0, text: 15, accent: 0 };
    const follow = (before: ColorTweakState, after: ColorTweakState, picked?: string) => {
      const [first, second] = [before, after].map((color) => ({
        ...makeState(),
        color,
        secondary: color,
      }));
      const { color, secondary } = followBaseRoles(
        first,
        second,
        { color: original, secondary: original },
        (...token) => token.join('.') === picked,
      );
      return [color.semanticMappings, secondary?.semanticMappings];
    };
    const linked = { ...pinned, surface: 'bg' };
    expect(follow(at(3, pinned), at(0, pinned))).toEqual([linked, linked]);
    expect(follow(at(3, pinned), at(0, pinned), 'secondary.surface')).toEqual([linked, pinned]);

    // Another slot is a change of its own, and a role that has not moved changes no link.
    const other = { ...pinned, surface: 4 };
    expect(follow(at(3, other), at(0, other))).toEqual([other, other]);
    expect(follow(at(0, pinned), at(0, pinned))).toEqual([pinned, pinned]);
    expect(follow(at(3, pinned), at(5, pinned))).toEqual([pinned, pinned]);
  });

  it.each(['color', 'text'] as const)(
    'counts the changes of a %s palette with light/dark pairs',
    (kind) => {
      const pair = { light: '#fff', dark: '#000' };
      const cfg: PanelConfig = {
        ...FIXTURE_PANEL_CONFIG,
        tabs: [
          {
            id: 'color',
            label: 'Color',
            colorExtras: {
              id: 'c',
              baseRoles: {},
              baseDefaults: {},
              defaultShikiTheme: 'dracula',
              colorSchemes: {},
              panelSettings: { colorScheme: 'default', colorMode: false },
            },
            tiers: [
              {
                id: 'palette',
                label: 'Palette',
                items: [
                  {
                    id: 'p0',
                    cssVar: '--p0',
                    label: 'P0',
                    default: '#fff',
                    modes: pair,
                    type: { kind },
                  },
                ],
              },
              {
                id: 'semantic',
                label: 'Semantic',
                referencesTier: 'palette',
                items: [
                  {
                    id: 'accent',
                    cssVar: '--accent',
                    label: 'Accent',
                    default: 'p0',
                    type: { kind },
                  },
                ],
              },
            ],
          },
        ],
      };
      expect(() => assertValidPanelConfig(cfg)).not.toThrow();
      const index = buildTokenIndex(cfg);
      expect(index.entries.map((entry) => entry.source)).toEqual(['palette-slot', 'semantic']);

      const color = {
        ...baseline,
        palette: ['light-dark(#fff, #000)'],
        foreground: 0,
        semanticMappings: { accent: 0 },
      };
      const state = { ...makeState(), color: { ...color, palette: ['light-dark(red, blue)'] } };
      const changed = changedEntries(index.tracked, state, color, cfg);
      expect(changed.map((entry) => entry.cssVar)).toEqual(['--p0']);
      expect(formatCssDeclarations(changed, state, cfg)).toBe('--p0: light-dark(red, blue);');
    },
  );

  it('counts and reverts an item with a light/dark pair in a tier of its own', () => {
    const cfg: PanelConfig = {
      ...FIXTURE_PANEL_CONFIG,
      tabs: FIXTURE_PANEL_CONFIG.tabs.map((tab) =>
        tab.id !== 'color'
          ? tab
          : {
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
                      type: { kind: 'color' as const },
                      modes: { light: '#fff', dark: '#000' },
                    },
                  ],
                },
              ],
            },
      ),
    };
    const index = buildTokenIndex(cfg);
    const original = {
      ...baseline,
      semanticMappings: {
        ...baseline.semanticMappings,
        card: { literal: { light: '#fff', dark: '#000' } },
      },
    };
    const state = makeState();
    state.color.semanticMappings.card = { literal: { light: 'red', dark: '#000' } };
    const changed = changedEntries(index.tracked, state, original, cfg);
    expect(formatCssDeclarations(changed, state, cfg)).toBe('--card: light-dark(red, #000);');
    expect(
      changedEntries(index.tracked, revertEntry(changed[0], original, cfg)(state), original, cfg),
    ).toEqual([]);
  });

  it('counts and reverts the changes of a custom tab, also when it carries `colorExtras`', () => {
    const color = FIXTURE_PANEL_CONFIG.tabs.find((tab) => tab.id === 'color')!;
    const colorExtras = {
      ...color.colorExtras!,
      panelSettings: { colorScheme: 'default', colorMode: false as const },
    };
    const cfg: PanelConfig = {
      ...FIXTURE_PANEL_CONFIG,
      tabs: [{ id: 'brand', label: 'Brand', colorExtras, tiers: color.tiers }],
    };
    expect(() => assertValidPanelConfig(cfg)).not.toThrow();
    const index = buildTokenIndex(cfg);
    const state = {
      ...makeState(),
      tabs: { brand: { palette: { 'fixture-p2': 'red' }, semantic: { accent: 'fixture-p3' } } },
    };
    const changed = changedEntries(index.tracked, state, baseline, cfg);
    expect(formatCssDeclarations(changed, state, cfg)).toBe(
      '--fixture-p2: red;\n--fixture-semantic-accent: var(--fixture-p3);',
    );
    const reverted = changed.reduce(
      (next, entry) => revertEntry(entry, baseline, cfg)(next),
      state as TweakState,
    );
    expect(reverted.tabs).toEqual({});
  });

  it('flattenApplyOverrides diffs the secondary cluster against its configured defaults', () => {
    const secondaryTab: TabConfig = {
      id: 'color-secondary',
      label: 'Secondary',
      colorExtras: {
        id: 'secondary',
        label: 'Secondary',
        baseRoles: {},
        baseDefaults: { background: 0, foreground: 1, cursor: 0, selectionBg: 0, selectionFg: 1 },
        defaultShikiTheme: 'dracula' as const,
        colorSchemes: {},
        panelSettings: { colorScheme: '', colorMode: false as const },
      },
      tiers: [
        {
          id: 'palette',
          label: 'Palette',
          items: [
            {
              id: 'secondary-p0',
              cssVar: '--secondary-p0',
              label: 'P0',
              default: '#000000',
              type: { kind: 'color' as const },
            },
            {
              id: 'secondary-p1',
              cssVar: '--secondary-p1',
              label: 'P1',
              default: '#ffffff',
              type: { kind: 'color' as const },
            },
          ],
        },
        {
          id: 'semantic',
          label: 'Semantic',
          semantic: true as const,
          items: [
            {
              id: 'surface',
              cssVar: '--secondary-surface',
              label: 'Surface',
              default: 'secondary-p0',
              type: { kind: 'color' as const },
            },
          ],
        },
      ],
    };
    const cfg = { ...FIXTURE_PANEL_CONFIG, tabs: [...FIXTURE_PANEL_CONFIG.tabs, secondaryTab] };
    const state = makeState();
    state.secondary = {
      palette: ['#123456', '#ffffff'],
      background: 0,
      foreground: 1,
      cursor: 0,
      selectionBg: 0,
      selectionFg: 1,
      semanticMappings: { surface: 0 },
      shikiTheme: 'dracula',
    };
    expect(flattenApplyOverrides(state, baseline, cfg)).toEqual({ '--secondary-p0': '#123456' });
  });
});
