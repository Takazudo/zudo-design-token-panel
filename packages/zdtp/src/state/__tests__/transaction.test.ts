// @vitest-environment jsdom

import { describe, expect, it } from 'vite-plus/test';

import { FIXTURE_PANEL_CONFIG } from '../../__tests__/_test-helpers';
import { createPersist } from '../persist';
import { createTweakStateTransaction } from '../transaction';
import type { SemanticValue, TweakState } from '../tweak-state';

const initial: TweakState = {
  color: {
    palette: Array.from({ length: 16 }, () => '#000000'),
    background: 0,
    foreground: 15,
    cursor: 6,
    selectionBg: 0,
    selectionFg: 15,
    semanticMappings: {},
    shikiTheme: '',
  },
  spacing: { gap: '1px' },
  typography: {},
  size: {},
};

describe('commitTweakState', () => {
  it('runs apply, save, then setState and records an apply as the sole entry', () => {
    const calls: string[] = [];
    let current: TweakState | null = initial;
    const { commitTweakState: commit, history } = createTweakStateTransaction({
      cfg: FIXTURE_PANEL_CONFIG,
      getState: () => current,
      setState: (next) => {
        current = next;
        calls.push('setState');
      },
    });
    const entryReasons = () => history.getSnapshot().entries.map((item) => item.reason);

    commit(
      'import',
      { ...initial, spacing: { gap: '2px' } },
      {
        apply: () => calls.push('apply'),
        save: () => calls.push('save'),
        timestamp: 1,
      },
    );
    commit(
      'reset',
      { ...initial, spacing: { gap: '3px' } },
      {
        apply: () => calls.push('apply'),
        save: () => calls.push('save'),
        timestamp: 2,
      },
    );
    expect(entryReasons()).toEqual(['import', 'reset']);

    commit(
      'apply',
      { ...initial, spacing: {} },
      {
        apply: () => calls.push('apply'),
        save: () => calls.push('save'),
        resetHistory: true,
        timestamp: 3,
      },
    );

    expect(calls).toEqual([
      'apply',
      'save',
      'setState',
      'apply',
      'save',
      'setState',
      'apply',
      'save',
      'setState',
    ]);
    expect(entryReasons()).toEqual(['apply']);
  });
});

describe('the path that a history entry shows', () => {
  /** The path that is recorded for an edit from `before` to `after`. */
  const pathOf = (before: TweakState, after: TweakState) => {
    let current: TweakState | null = before;
    const { commitTweakState, history } = createTweakStateTransaction({
      cfg: FIXTURE_PANEL_CONFIG,
      getState: () => current,
      setState: (next) => {
        current = next;
      },
    });
    commitTweakState('revert', after, { address: 'key', apply: false, save: false });
    return history.getSnapshot().entries[0].path;
  };
  const withColor = (color: Partial<TweakState['color']>) => ({
    ...initial,
    color: { ...initial.color, ...color },
  });
  const accent = (value: SemanticValue) => withColor({ semanticMappings: { accent: value } });

  it('is the token, also if several parts of its value differ', () => {
    const accentPath = ['color', 'semanticMappings', 'accent'];
    expect(
      pathOf(accent({ literal: 'red' }), accent({ ref: { tier: 'ramp', item: 'a' } })),
    ).toEqual(accentPath);
    expect(
      pathOf(
        accent({ literal: { light: 'red', dark: 'blue' } }),
        accent({ literal: { light: '#fff', dark: '#000' } }),
      ),
    ).toEqual(accentPath);
    expect(
      pathOf(
        accent({ literal: { light: 'red', dark: 'blue' } }),
        accent({ literal: { light: 'red', dark: '#000' } }),
      ),
    ).toEqual([...accentPath, 'literal', 'dark']);
  });

  it('is the token, also if it was the only one in its tab', () => {
    const tabs = { easing: { raw: { 'ease-1.5': 'ease-in' } } };
    expect(pathOf({ ...initial, tabs }, { ...initial, tabs: {} })).toEqual([
      'tabs',
      'easing',
      'raw',
      'ease-1.5',
    ]);
    expect(pathOf(initial, { ...initial, tabs })).toEqual(['tabs', 'easing', 'raw', 'ease-1.5']);
  });

  it('is missing if several tokens differ', () => {
    const palette = initial.color.palette.map((color, slot) => (slot < 2 ? '#111111' : color));
    expect(pathOf(initial, withColor({ palette }))).toBeUndefined();
    expect(pathOf(initial, withColor({ palette, background: 1 }))).toBeUndefined();
  });
});

describe('createPersist', () => {
  it('commits slice updates as persist transactions addressed to the changed leaf', () => {
    let current: TweakState | null = initial;
    const { commitTweakState, history } = createTweakStateTransaction({
      cfg: FIXTURE_PANEL_CONFIG,
      getState: () => current,
      setState: (next) => {
        current = next;
      },
    });
    const { persistSpacing, persistTab, persistSecondary } = createPersist(commitTweakState);

    persistSpacing((prev) => ({ ...prev, gap: '4px' }));
    persistTab('notes', (prev) => ({ ...prev, base: { accent: '1rem' } }));
    persistSecondary(() => undefined);

    expect(current?.spacing).toEqual({ gap: '4px' });
    expect(current?.tabs).toEqual({ notes: { base: { accent: '1rem' } } });
    expect(current && 'secondary' in current).toBe(false);
    expect(history.getSnapshot().entries.map((entry) => [entry.reason, entry.address])).toEqual([
      ['persist', 'spacing.gap'],
      ['persist', 'tabs.notes.base.accent'],
    ]);
  });
});
