// @vitest-environment jsdom
// A host theme toggle before the first open must not cost the user their saved overrides.
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import * as mod from '../index';
import {
  __resetPanelConfigForTests,
  configurePanel,
  type PanelConfig,
} from '../config/panel-config';
import { getStorageKeyV4, type PersistedEnvelopeV4 } from '../state/tweak-state';
import {
  colorSlot,
  FIXTURE_PANEL_CONFIG as cfg,
  flushEffects,
  switchTheme,
  TWO_SCHEME_TABS,
} from './_test-helpers';

function reset() {
  mod.__resetInstanceBindingsForTests();
  __resetPanelConfigForTests();
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('style');
  document.documentElement.removeAttribute('data-theme');
  localStorage.clear();
  const w = window as unknown as Record<string, unknown>;
  delete w.__zudoDesignTokenPanelAdapter;
  delete w.__zudoDesignTokenPanelLifecycle;
}

const read = () =>
  JSON.parse(localStorage.getItem(getStorageKeyV4(cfg)) ?? 'null') as PersistedEnvelopeV4 | null;

const spacingInput = (name: string) =>
  document.querySelector<HTMLInputElement>(`[aria-label="--zd-spacing-${name} value"]`);

async function editSpacing(name: string, value: string) {
  const input = spacingInput(name)!;
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await flushEffects();
}

/** Save `state`, then load the page with the panel mounted but closed. */
async function mountClosed(config: PanelConfig, state: object) {
  localStorage.setItem(getStorageKeyV4(config), JSON.stringify(state));
  const handle = configurePanel(config);
  mod.enableAutoload(config);
  mod.reapplyPersistedOverrides();
  await flushEffects();
  return handle;
}

describe('theme toggle before the first open', () => {
  beforeEach(reset);
  afterEach(reset);

  it('keeps every saved override through toggle, open and edit', async () => {
    const saved = {
      color: {},
      spacing: { 'hsp-md': '24px' },
      typography: { 'text-base': '2rem' },
      size: { 'radius-lg': '20px' },
      tabs: {},
    };
    const handle = await mountClosed(cfg, saved);

    window.dispatchEvent(new Event('color-scheme-changed'));
    await flushEffects();
    handle.open();
    await flushEffects();
    expect(spacingInput('hgap-md')?.value).toBe('24');

    await editSpacing('vgap-sm', '99px');
    expect(read()).toMatchObject({
      spacing: { 'hsp-md': '24px' },
      typography: saved.typography,
      size: saved.size,
    });
  });

  it('shows the colors saved for the new scheme, and keeps both schemes through open and edit', async () => {
    const style = document.documentElement.style;
    const painted = () => [
      style.getPropertyValue('--m0'),
      style.getPropertyValue('--zd-spacing-hgap-md'),
    ];
    document.documentElement.setAttribute('data-theme', 'light');
    const handle = await mountClosed(
      { ...cfg, tabs: TWO_SCHEME_TABS },
      {
        color: { L: colorSlot('#111111'), D: colorSlot('#222222') },
        spacing: { 'hsp-md': '24px' },
        typography: {},
        size: {},
      },
    );
    expect(painted()).toEqual(['#111111', '24px']);

    await switchTheme('dark');
    expect(painted()).toEqual(['#222222', '24px']);
    handle.open();
    await flushEffects();
    expect(painted()).toEqual(['#222222', '24px']);

    await editSpacing('vgap-sm', '99px');
    const env = read();
    expect([env?.color.L.palette[0], env?.color.D.palette[0]]).toEqual(['#111111', '#222222']);
    expect(env?.spacing).toMatchObject({ 'hsp-md': '24px' });
  });
});
