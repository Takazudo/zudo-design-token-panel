// @vitest-environment jsdom
// Revert all, Reset and Undo must not lose the colors saved for the other color scheme.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { __resetInstanceBindingsForTests } from '../index';
import {
  __resetPanelConfigForTests,
  configurePanel,
  storageKey_stateV1,
  storageKey_stateV2,
  storageKey_stateV3,
  type PanelConfig,
} from '../config/panel-config';
import { getStorageKeyV4, type PersistedEnvelopeV4 } from '../state/tweak-state';
import type { TabConfig } from '../tokens/tier-model';
import { colorSlot, flushEffects, switchTheme, TWO_SCHEME_TABS } from './_test-helpers';

const cfg: PanelConfig = {
  storagePrefix: 'swh',
  consoleNamespace: 'swh',
  modalClassPrefix: 'swh-modal',
  schemaId: 'zudo-design-tokens/v1',
  exportFilenameBase: 'x',
  tabs: TWO_SCHEME_TABS,
  colorPresets: {},
};

const SECONDARY_TAB: TabConfig = {
  id: 'color-secondary',
  label: 'Accent',
  colorExtras: {
    id: 's',
    label: 'S',
    baseRoles: {},
    baseDefaults: {},
    defaultShikiTheme: 'dracula',
    colorSchemes: {},
    panelSettings: { colorScheme: '', colorMode: false },
  },
  tiers: [
    {
      id: 'palette',
      label: 'Accent palette',
      items: ['#101010', '#202020'].map((color, i) => ({
        id: `s${i}`,
        cssVar: `--s${i}`,
        label: `s${i}`,
        default: color,
        type: { kind: 'color' as const },
      })),
    },
  ],
};

const SAVED = {
  color: { L: colorSlot('#111111'), D: colorSlot('#222222') },
  spacing: { 'hsp-md': '24px' },
  typography: {},
  size: {},
};

function reset() {
  __resetInstanceBindingsForTests();
  __resetPanelConfigForTests();
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('style');
  document.documentElement.removeAttribute('data-theme');
  localStorage.clear();
}

async function openPanel(saved: object, config: PanelConfig = cfg) {
  document.documentElement.setAttribute('data-theme', 'light');
  localStorage.setItem(getStorageKeyV4(config), JSON.stringify(saved));
  configurePanel(config).open();
  await flushEffects();
}

const read = () =>
  JSON.parse(localStorage.getItem(getStorageKeyV4(cfg)) ?? 'null') as PersistedEnvelopeV4 | null;

/** What is saved: the first palette color per scheme, and the spacing overrides. */
function savedValues() {
  const env = read();
  if (!env) return null;
  return {
    colors: Object.fromEntries(Object.entries(env.color).map(([k, slot]) => [k, slot.palette[0]])),
    spacing: env.spacing,
  };
}

/** What is painted inline: the first palette color and one spacing token. */
function painted() {
  const { style } = document.documentElement;
  return {
    color: style.getPropertyValue('--m0'),
    spacing: style.getPropertyValue('--zd-spacing-hgap-md'),
  };
}

async function press(selector: string) {
  const el = document.querySelector<HTMLElement>(selector);
  expect(el, selector).not.toBeNull();
  el!.click();
  await flushEffects();
}
const revertAll = () => press('.tokenpanel-changed-revert-all');
const undo = () => press('[aria-label="Undo"]');
const redo = () => press('[aria-label="Redo"]');
async function resetFromHeader() {
  const links = [...document.querySelectorAll<HTMLElement>('.tokenpanel-action-link')];
  links.find((el) => el.textContent?.trim() === 'Reset')!.click();
  await flushEffects();
}

beforeEach(reset);
afterEach(reset);

describe('Revert all and Undo with two color schemes', () => {
  it('Revert all only removes what its count covers', async () => {
    await openPanel(SAVED);
    expect(painted()).toEqual({ color: '#111111', spacing: '24px' });

    await revertAll();
    // No slot for L: one with default values would be painted over the stylesheet.
    expect(savedValues()).toEqual({ colors: { D: '#222222' }, spacing: {} });
    expect(painted()).toEqual({ color: '', spacing: '' });
  });

  it('Undo after Revert all restores both schemes', async () => {
    await openPanel(SAVED);
    await revertAll();
    await undo();
    expect(savedValues()).toEqual({ colors: { L: '#111111', D: '#222222' }, spacing: { 'hsp-md': '24px' } });
    expect(painted()).toEqual({ color: '#111111', spacing: '24px' });

    await redo();
    expect(savedValues()).toEqual({ colors: { D: '#222222' }, spacing: {} });
    expect(painted()).toEqual({ color: '', spacing: '' });
  });

  it('Undo after the header Reset restores both schemes', async () => {
    await openPanel(SAVED);
    await resetFromHeader();
    expect(savedValues()).toBeNull();
    expect(painted()).toEqual({ color: '', spacing: '' });

    await undo();
    expect(savedValues()).toEqual({ colors: { L: '#111111', D: '#222222' }, spacing: { 'hsp-md': '24px' } });
    expect(painted()).toEqual({ color: '#111111', spacing: '24px' });

    await redo();
    expect(savedValues()).toBeNull();
    expect(painted()).toEqual({ color: '', spacing: '' });
  });

  it('Revert all with no other scheme saved removes every storage key', async () => {
    const legacyKeys = [storageKey_stateV1(cfg), storageKey_stateV2(cfg), storageKey_stateV3(cfg)];
    for (const key of legacyKeys) localStorage.setItem(key, JSON.stringify(SAVED));
    await openPanel({ ...SAVED, color: { L: SAVED.color.L } });
    await revertAll();
    for (const key of [getStorageKeyV4(cfg), ...legacyKeys]) {
      expect(localStorage.getItem(key), key).toBeNull();
    }
    expect(painted()).toEqual({ color: '', spacing: '' });
  });

  it('Revert all takes the secondary slot of the active scheme, and Undo returns it', async () => {
    const config = { ...cfg, tabs: [...TWO_SCHEME_TABS, SECONDARY_TAB] };
    const slot = (first: string) => ({ ...colorSlot(first), palette: [first, '#202020'], foreground: 1 });
    const secondary = { L: slot('#aaaaaa'), D: slot('#bbbbbb') };
    await openPanel({ ...SAVED, secondary }, config);
    const accent = () => document.documentElement.style.getPropertyValue('--s0');
    expect(accent()).toBe('#aaaaaa');

    await revertAll();
    expect(read()?.secondary).toEqual({ D: secondary.D });
    expect(accent()).toBe('');

    await undo();
    expect(read()?.secondary?.L.palette).toEqual(secondary.L.palette);
    expect(read()?.secondary?.D).toEqual(secondary.D);
    expect(accent()).toBe('#aaaaaa');
  });
});

describe('Undo and Redo of a removal under the other color scheme', () => {
  it('Reset: Undo shows the colors of the scheme that is active now', async () => {
    await openPanel(SAVED);
    await resetFromHeader();
    await switchTheme('dark');
    expect(painted()).toEqual({ color: '', spacing: '' });

    await undo();
    expect(savedValues()).toEqual({ colors: { L: '#111111', D: '#222222' }, spacing: { 'hsp-md': '24px' } });
    expect(painted()).toEqual({ color: '#222222', spacing: '24px' });

    await redo();
    expect(savedValues()).toBeNull();
    expect(painted()).toEqual({ color: '', spacing: '' });
  });

  it('Revert all: Undo and Redo leave the colors of the scheme that is active now', async () => {
    await openPanel(SAVED);
    await revertAll();
    await switchTheme('dark');
    expect(painted()).toEqual({ color: '#222222', spacing: '' });

    await undo();
    expect(savedValues()).toEqual({ colors: { L: '#111111', D: '#222222' }, spacing: { 'hsp-md': '24px' } });
    expect(painted()).toEqual({ color: '#222222', spacing: '24px' });

    await redo();
    expect(savedValues()).toEqual({ colors: { D: '#222222' }, spacing: {} });
    expect(painted()).toEqual({ color: '#222222', spacing: '' });
  });

  it('Reset can be undone when only the other scheme had something saved', async () => {
    await openPanel({ ...SAVED, color: { D: SAVED.color.D }, spacing: {} });
    await resetFromHeader();
    expect(savedValues()).toBeNull();

    await undo();
    // L had no slot and shows its stylesheet colors, so it gets none now.
    expect(savedValues()).toEqual({ colors: { D: '#222222' }, spacing: {} });
    expect(painted()).toEqual({ color: '', spacing: '' });
  });
});

describe('the history list across a Reset', () => {
  async function editSpacing(value: string) {
    const input = document.querySelector<HTMLInputElement>('[aria-label="--zd-spacing-vgap-sm value"]')!;
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await flushEffects();
  }
  const D = () => read()?.color.D?.palette[0];

  it('brings the other scheme back on a jump behind the Reset, and removes it on a jump past it', async () => {
    await openPanel(SAVED);
    await editSpacing('20px');
    await resetFromHeader();
    await editSpacing('30px');
    expect(D()).toBeUndefined();
    await press('[aria-label="History rail"]');

    // The list shows the newest entry first.
    const entry = (n: number) => `.tokenpanel-history-entry:nth-child(${n})`;
    await press(entry(3));
    expect(D()).toBe('#222222');
    expect(read()?.color.L.palette[0]).toBe('#111111');
    expect(read()?.spacing).toEqual({ 'hsp-md': '24px', 'vsp-sm': '20px' });

    await press(entry(1));
    expect(D()).toBeUndefined();
    expect(read()?.spacing).toEqual({ 'vsp-sm': '30px' });

    await press('.tokenpanel-history-start');
    expect(savedValues()).toEqual({ colors: { L: '#111111', D: '#222222' }, spacing: { 'hsp-md': '24px' } });
  });
});
