// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import { __resetInstanceBindingsForTests } from '../index';
import {
  __resetPanelConfigForTests,
  configurePanel,
  type PanelConfig,
} from '../config/panel-config';
import {
  applyFullState,
  getActivePrimaryCluster,
  initColorFromScheme,
  type TweakState,
} from '../state/tweak-state';
import { deserialize, serialize, SCHEMA_V2 } from '../utils/design-token-serde';
import type { TabConfig } from '../tokens/tier-model';
import { FIXTURE_PANEL_CONFIG } from './_test-helpers';

const text = { kind: 'text' as const };
const ROLES: TabConfig = {
  id: 'roles',
  label: 'Roles',
  tiers: [
    {
      id: 'raw',
      label: 'Raw',
      items: [
        { id: 'surface', cssVar: '--surface', label: 'Surface', default: '#fff', type: text },
        { id: 'ink', cssVar: '--ink', label: 'Ink', default: '#000', type: text },
      ],
    },
    {
      id: 'semantic',
      label: 'Semantic',
      referencesTier: 'raw',
      items: [
        { id: 'page', cssVar: '--page', label: 'Page', default: 'surface', type: text },
        {
          id: 'text',
          cssVar: '--text',
          label: 'Text',
          default: 'ink',
          type: text,
          modes: { light: '#111', dark: '#eee' },
        },
      ],
    },
  ],
};
const cfg: PanelConfig = { ...FIXTURE_PANEL_CONFIG, tabs: [...FIXTURE_PANEL_CONFIG.tabs, ROLES] };

const read = (name: string) => document.documentElement.style.getPropertyValue(name);
const state = (tabs?: TweakState['tabs']): TweakState => ({
  color: initColorFromScheme(getActivePrimaryCluster(cfg), cfg),
  spacing: {},
  typography: {},
  size: {},
  ...(tabs ? { tabs } : {}),
});

function reset(): void {
  __resetInstanceBindingsForTests();
  __resetPanelConfigForTests();
  localStorage.clear();
  document.documentElement.removeAttribute('style');
}

beforeEach(() => {
  reset();
  configurePanel(cfg);
});
afterEach(reset);

describe('reference tiers on the page', () => {
  it.each(['var(--ink)', 'ink'])('an imported %s selects ink', (value) => {
    const { state: imported } = deserialize(
      { $schema: SCHEMA_V2, tabs: { roles: { raw: { '--page': value } } } },
      {},
      cfg,
    );
    applyFullState(imported, cfg);
    expect(read('--page')).toBe('var(--ink)');
  });

  it('an edited light/dark row shows its pair', () => {
    applyFullState(state({ roles: { semantic: { text: 'light-dark(red, blue)' } } }), cfg);
    expect(read('--text')).toBe('light-dark(red, blue)');
  });

  it.each([false, true])(
    'the export of an untouched panel imports as the manifest values (includeDefaults: %s)',
    (includeDefaults) => {
      const colorDefaults = state().color;
      const doc = JSON.parse(
        JSON.stringify(serialize(state(), { colorDefaults, includeDefaults }, cfg)),
      );
      const imported = deserialize(doc, { colorDefaults }, cfg);
      expect(imported.warnings).toEqual([]);
      applyFullState(imported.state, cfg);
      expect([read('--page'), read('--text')]).toEqual([
        'var(--surface)',
        'light-dark(#111, #eee)',
      ]);
    },
  );
});
