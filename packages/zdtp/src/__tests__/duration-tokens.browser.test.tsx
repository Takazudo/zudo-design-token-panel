// @vitest-environment browser
/**
 * Duration tokens are declared as `length` or `number` with unit `ms` or `s`.
 * Every surface that shows one has to read that unit: "used on page", the
 * Inspect tab and the row's motion preview.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import type { PanelConfig } from '../config/panel-config';
import { findTokensForElement } from '../element-inspect/find-tokens-for-element';
import { findElementsUsingToken } from '../highlight/find-elements';
import { tierKindToProbeKind } from '../highlight/highlight-orchestrator';
import DesignTokenTweakPanel from '../panel';
import { getOpenKey, getPositionKey, getSizeKey, getStorageKeyV4 } from '../state/tweak-state';
import type { TabConfig, TierValueKind } from '../tokens/tier-model';
import { buildTokenIndex } from '../utils/token-index';
import { act, renderZr, unmountZrIn } from '../zr/test-utils';
import { FIXTURE_PANEL_CONFIG, flushEffects } from './_test-helpers';

const MOTION_TAB: TabConfig = {
  id: 'motion',
  label: 'Motion',
  tiers: [
    {
      id: 'dur',
      label: 'Durations',
      preview: 'duration',
      items: [
        {
          id: 'fast',
          cssVar: '--m-fast',
          label: 'Fast',
          default: '150ms',
          type: { kind: 'length', step: 1, unit: 'ms', units: ['ms', 's'] },
        },
        {
          id: 'slow',
          cssVar: '--m-slow',
          label: 'Slow',
          default: '400ms',
          type: { kind: 'length', step: 1, unit: 'ms' },
        },
      ],
    },
  ],
};
const CONFIG: PanelConfig = {
  ...FIXTURE_PANEL_CONFIG,
  tabs: [...FIXTURE_PANEL_CONFIG.tabs, MOTION_TAB],
};

let container: HTMLDivElement;
let hostStyle: HTMLStyleElement;

function installHost(css: string, html: string): void {
  hostStyle.textContent = css;
  document.body.insertAdjacentHTML('beforeend', html);
}

async function openMotionTab(savedDurations: Record<string, string> = {}): Promise<void> {
  localStorage.setItem(getOpenKey(CONFIG), '1');
  localStorage.setItem(getPositionKey(CONFIG), JSON.stringify({ top: 20, left: 20 }));
  localStorage.setItem(getSizeKey(CONFIG), JSON.stringify({ width: 760, height: 560 }));
  localStorage.setItem(
    getStorageKeyV4(CONFIG),
    JSON.stringify({
      color: {},
      spacing: {},
      typography: {},
      size: {},
      tabs: { motion: { dur: savedDurations } },
    }),
  );
  document.body.appendChild(container);
  act(() => {
    renderZr(() => <DesignTokenTweakPanel instanceConfig={CONFIG} />, container);
  });
  await flushEffects();
  [...container.querySelectorAll<HTMLElement>('[role="tab"]')]
    .find((tab) => tab.textContent?.startsWith('Motion'))!
    .click();
  await flushEffects();
}

const row = (itemId: string) =>
  container.querySelector<HTMLElement>(`[data-testid="tier-item-${itemId}"]`)!;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  document.body.innerHTML = '';
  container = document.createElement('div');
  hostStyle = document.createElement('style');
  document.head.appendChild(hostStyle);
});

afterEach(async () => {
  await flushEffects();
  act(() => unmountZrIn(container));
  hostStyle.remove();
  document.body.innerHTML = '';
  localStorage.clear();
  sessionStorage.clear();
});

describe('used on page', () => {
  it('a duration token declared as length/ms is found on the page', () => {
    installHost(
      ':root { --dur: 120ms; } .u { transition: opacity var(--dur); }',
      '<div class="u" id="u">x</div>',
    );
    const kind = tierKindToProbeKind({ kind: 'length', step: 10, unit: 'ms' });
    const viaManifest = findElementsUsingToken('--dur', {
      ...(kind ? { kind } : {}),
      mode: 'differential',
    }).elements.map((e) => e.id);
    const viaTime = findElementsUsingToken('--dur', {
      kind: 'time',
      mode: 'differential',
    }).elements.map((e) => e.id);
    expect({ kind, viaManifest, viaTime }).toEqual({
      kind: 'time',
      viaManifest: ['u'],
      viaTime: ['u'],
    });
  });

  it.each<[string, TierValueKind, string, string]>([
    [
      'a number token in seconds',
      { kind: 'number', step: 0.1, unit: 's' },
      '0.2s',
      'animation: spin var(--t) linear',
    ],
    [
      'a number token with a length unit',
      { kind: 'number', step: 1, unit: 'px' },
      '12px',
      'padding: var(--t)',
    ],
    [
      'a number token with a container unit',
      { kind: 'number', step: 1, unit: 'cqi' },
      '12cqi',
      'width: var(--t)',
    ],
    [
      'a unitless number token',
      { kind: 'number', step: 0.1, unit: '' },
      '0.5',
      'opacity: var(--t)',
    ],
    [
      'a number token in percent',
      { kind: 'number', step: 1, unit: '%' },
      '50%',
      'opacity: var(--t)',
    ],
    [
      'a length token without a unit',
      { kind: 'length', step: 1, unit: '' },
      '0',
      'margin-top: var(--t)',
    ],
  ])('finds the element that uses %s', (_name, type, value, declaration) => {
    installHost(`:root { --t: ${value}; } .u { ${declaration}; }`, '<div class="u" id="u">x</div>');
    const { elements } = findElementsUsingToken('--t', {
      kind: tierKindToProbeKind(type),
      mode: 'differential',
    });
    expect(elements.map((e) => e.id)).toEqual(['u']);
  });

  it('the chain popover of a duration row counts the elements that use it', async () => {
    installHost(
      ':root { --m-fast: 150ms; } .u { transition: color var(--m-fast) ease; }',
      '<div class="u">a</div><div class="u">b</div>',
    );
    await openMotionTab();
    row('fast').querySelector<HTMLElement>('.tokenpanel-chain-button')!.click();
    await flushEffects();
    expect(
      document.querySelector('.tokenpanel-chain-used-row .tokenpanel-chain-row-value')?.textContent,
    ).toBe('2 elements');
  });
});

describe('Inspect tab', () => {
  it('confirms a duration token inside a transition or animation shorthand', () => {
    installHost(
      ':root { --m-fast: 150ms; } .t { transition: color var(--m-fast) ease; } .a { animation: spin var(--m-fast) linear; }',
      '<div class="t">x</div><div class="a">x</div>',
    );
    const index = buildTokenIndex(CONFIG);
    const matches = ['.t', '.a'].flatMap((selector) =>
      findTokensForElement(document.querySelector(selector)!, index).own.flatMap(
        (group) => group.matches,
      ),
    );
    expect(
      matches.map(({ property, cssVar, confirmed }) => ({ property, cssVar, confirmed })),
    ).toEqual([
      { property: 'transition', cssVar: '--m-fast', confirmed: true },
      { property: 'animation', cssVar: '--m-fast', confirmed: true },
    ]);
  });
});

describe('duration preview', () => {
  const previewDuration = (itemId: string) =>
    row(itemId).querySelector<HTMLElement>('.tokenpanel-preview-glyph-dot')?.style
      .transitionDuration;

  it('uses the unit of the stored value', async () => {
    await openMotionTab({ fast: '0.3s' });
    expect(previewDuration('fast')).toBe('0.3s');
  });

  it('uses the unit of the manifest for a bare number and for the default', async () => {
    await openMotionTab({ fast: '250' });
    expect(previewDuration('fast')).toBe('250ms');
    expect(previewDuration('slow')).toBe('400ms');
  });
});
