// @vitest-environment browser
// A chip in the chain popover opens the row of its token, in the panel that the chip belongs to.
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import { act, renderZr, unmountZrIn } from '../../zr/test-utils';
import DesignTokenTweakPanel from '../../panel';
import type { PanelConfig } from '../../config/panel-config';
import { getOpenKey, getPositionKey, getSizeKey, getStorageKeyV4 } from '../../state/tweak-state';
import {
  EXAMPLE_COLOR_TAB,
  EXAMPLE_PALETTE_TAB,
  EXAMPLE_PANEL_CONFIG,
} from '../../__tests__/_example-ramp-native-tier2';
import { flushEffects } from '../../__tests__/_test-helpers';

// @ts-ignore Vite-specific query
const panelCssModule = import('../../styles/panel.css?inline');

// A tab with the reserved id `palette` has views of its own, without chain buttons.
const CONFIG: PanelConfig = {
  ...EXAMPLE_PANEL_CONFIG,
  tabs: [
    { ...EXAMPLE_PALETTE_TAB, id: 'ramps', label: 'Ramps' },
    {
      ...EXAMPLE_COLOR_TAB,
      tiers: EXAMPLE_COLOR_TAB.tiers.map((tier) => ({
        ...tier,
        referencesRamps: [
          { tab: 'ramps', tier: 'base' },
          { tab: 'ramps', tier: 'accent' },
        ],
      })),
    },
  ],
};
const OTHER_CONFIG: PanelConfig = {
  ...CONFIG,
  storagePrefix: 'other-panel',
  consoleNamespace: 'otherPanel',
  modalClassPrefix: 'other-panel-modal',
};

const containers: HTMLElement[] = [];
let panelStyle: HTMLStyleElement;

async function mount(config: PanelConfig, position = { top: 20, left: 20 }): Promise<HTMLElement> {
  localStorage.setItem(getOpenKey(config), '1');
  localStorage.setItem(getPositionKey(config), JSON.stringify(position));
  localStorage.setItem(getSizeKey(config), JSON.stringify({ width: 460, height: 400 }));
  const container = document.createElement('div');
  document.body.appendChild(container);
  containers.push(container);
  act(() => {
    renderZr(() => <DesignTokenTweakPanel instanceConfig={config} />, container);
  });
  await flushEffects();
  return container;
}

async function click(element: HTMLElement | null | undefined): Promise<void> {
  expect(element).toBeTruthy();
  element!.click();
  await flushEffects();
}

const activeTab = (panel: HTMLElement) =>
  panel.querySelector('[role="tab"][aria-selected="true"]')?.textContent;
const popover = () => document.querySelector<HTMLElement>('.tokenpanel-chain-popover');
const changedOnly = (panel: HTMLElement) =>
  panel.querySelector<HTMLInputElement>('.tokenpanel-changed-only-checkbox')!;

/** Open the chain of `cssVar` on the Ramps tab and press the chip for `target`. */
async function pressChip(panel: HTMLElement, cssVar: string, target: string): Promise<void> {
  await click(
    panel.querySelector<HTMLElement>(`.tokenpanel-chain-button[aria-label$=" ${cssVar}"]`),
  );
  await click(
    popover()?.querySelector<HTMLElement>(`.tokenpanel-chain-chip[aria-label="Jump to ${target}"]`),
  );
}

/** The address of the row that has the focus, and whether the row is in view. */
function focusedRow(panel: HTMLElement) {
  const row = panel.querySelector<HTMLElement>('[data-address]:focus-within');
  const body = panel.querySelector('.tokenpanel-body')!.getBoundingClientRect();
  const { top, bottom } = row?.getBoundingClientRect() ?? { top: 0, bottom: 0 };
  return {
    address: row?.dataset.address,
    inView: bottom > body.top && top < body.bottom && bottom > top,
  };
}

beforeEach(async () => {
  localStorage.clear();
  panelStyle = document.createElement('style');
  panelStyle.textContent = ((await panelCssModule) as { default: string }).default;
  document.head.appendChild(panelStyle);
});

afterEach(async () => {
  await flushEffects();
  for (const container of containers.splice(0)) {
    act(() => unmountZrIn(container));
    container.remove();
  }
  panelStyle.remove();
  localStorage.clear();
});

describe('a chip in the chain popover', () => {
  it('opens the tab that shows its token, and focuses the row', async () => {
    const panel = await mount(CONFIG);
    expect(activeTab(panel)).toBe('Ramps');

    await pressChip(panel, '--palette-base-2', '--zd-surface');
    expect(activeTab(panel)).toBe('Color');
    expect(focusedRow(panel)).toEqual({ address: 'color/semantic/surface', inView: true });
    expect(popover()).toBeNull();
  });

  it('goes to a row of the same tab', async () => {
    const panel = await mount(CONFIG);
    await pressChip(panel, '--palette-base-2', '--palette-base-0');
    expect(activeTab(panel)).toBe('Ramps');
    expect(focusedRow(panel)).toEqual({ address: 'ramps/base/base-0', inView: true });
    expect(popover()).toBeNull();
  });

  it('turns the filters off that hide its token', async () => {
    localStorage.setItem(
      getStorageKeyV4(CONFIG),
      JSON.stringify({
        color: {},
        spacing: {},
        typography: {},
        size: {},
        tabs: { ramps: { base: { 'base-2': 'oklch(0.72 0.08 220)' } } },
      }),
    );
    const panel = await mount(CONFIG);
    const search = panel.querySelector<HTMLInputElement>('.tokenpanel-search-input')!;
    search.value = 'base-2';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    changedOnly(panel).click();
    await flushEffects();
    expect(panel.querySelectorAll('[role="tabpanel"]:not([hidden]) [data-address]')).toHaveLength(
      1,
    );

    await pressChip(panel, '--palette-base-2', '--zd-surface');
    expect(focusedRow(panel)).toEqual({ address: 'color/semantic/surface', inView: true });
    expect([search.value, changedOnly(panel).checked]).toEqual(['', false]);
  });

  it('stays in its own panel when the page has two', async () => {
    const first = await mount(CONFIG);
    const second = await mount(OTHER_CONFIG, { top: 20, left: 500 });

    await pressChip(second, '--palette-base-2', '--zd-surface');
    expect([activeTab(first), activeTab(second)]).toEqual(['Ramps', 'Color']);
    expect(focusedRow(second)).toEqual({ address: 'color/semantic/surface', inView: true });
    expect(first.querySelector('.tokenpanel-row--flash')).toBeNull();
  });
});
