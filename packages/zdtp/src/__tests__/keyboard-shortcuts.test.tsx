// @vitest-environment jsdom
// The shortcuts of the open panel on different keyboard layouts and with modifier keys.
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import { __resetInstanceBindingsForTests } from '../index';
import {
  __resetPanelConfigForTests,
  configurePanel,
  type PanelConfig,
} from '../config/panel-config';
import { getDockKey } from '../state/tweak-state';
import { FIXTURE_PANEL_CONFIG, FIXTURE_TABS, flushEffects } from './_test-helpers';

const CONFIG: PanelConfig = {
  ...FIXTURE_PANEL_CONFIG,
  tabs: FIXTURE_TABS.filter((tab) => tab.id !== 'color'),
};

function reset() {
  __resetInstanceBindingsForTests();
  __resetPanelConfigForTests();
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('style');
  localStorage.clear();
}

beforeEach(async () => {
  reset();
  configurePanel(CONFIG).open();
  await flushEffects();
});
afterEach(reset);

/** Press a key and say whether the panel has taken it. */
async function press(init: KeyboardEventInit, target: EventTarget = document) {
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    composed: true,
    ...init,
  });
  target.dispatchEvent(event);
  await flushEffects();
  return event.defaultPrevented;
}

const dock = () => localStorage.getItem(getDockKey(CONFIG));
const searchInput = () => document.querySelector<HTMLInputElement>('.tokenpanel-search-input')!;

describe('Alt with a digit key', () => {
  // `key` is the character that the combination types: Option+2 is "™" on a US Mac, and an AZERTY
  // keyboard types digits with Shift.
  it.each([
    ['US Windows or Linux', { key: '2' }],
    ['US Mac', { key: '™' }],
    ['French AZERTY', { key: 'é' }],
    ['French AZERTY with Shift', { key: '2', shiftKey: true }],
  ])('selects the dock mode on a keyboard for %s', async (_layout, init) => {
    expect(await press({ code: 'Digit2', altKey: true, ...init })).toBe(true);
    expect(dock()).toBe('right');
  });

  it('selects each of the four modes', async () => {
    const modes = [];
    for (const digit of [2, 3, 1, 4]) {
      await press({ key: '', code: `Digit${digit}`, altKey: true });
      modes.push(dock());
    }
    expect(modes).toEqual(['right', 'bottom', 'float', 'mini']);
  });

  it('works for input tools that send no physical key', async () => {
    expect(await press({ key: '3', altKey: true })).toBe(true);
    expect(dock()).toBe('bottom');
  });

  it('still works in a field where the combination types the digit', async () => {
    expect(await press({ key: '2', code: 'Digit2', altKey: true }, searchInput())).toBe(true);
    expect(dock()).toBe('right');
  });

  it('works on a US Mac while a checkbox has the focus', async () => {
    const checkbox = document.querySelector('[data-testid="tier-item-hsp-md"] [type="checkbox"]')!;
    expect(await press({ key: '™', code: 'Digit2', altKey: true }, checkbox)).toBe(true);
    expect(dock()).toBe('right');
  });

  it.each([
    ['"#" with Option+3 on a UK Mac', { key: '#', code: 'Digit3' }],
    ['a character by its code on the numeric keypad', { key: '1', code: 'Numpad1' }],
  ])('leaves a field alone that gets %s', async (_what, init) => {
    await press({ key: '2', code: 'Digit2', altKey: true });
    expect(await press({ altKey: true, ...init }, searchInput())).toBe(false);
    expect(dock()).toBe('right');
  });

  it.each([
    ['Ctrl+Alt, which is AltGr on Windows', { key: '²', ctrlKey: true }],
    ['Cmd+Option', { key: '2', metaKey: true }],
    ['Alt+Shift where that types another character', { key: '@', shiftKey: true }],
  ])('leaves %s to the page', async (_what, init) => {
    expect(await press({ code: 'Digit2', altKey: true, ...init })).toBe(false);
    expect(dock()).toBeNull();
  });
});

describe('a field in a web component of the page', () => {
  function pageField(mode: ShadowRootMode): HTMLInputElement {
    const component = document.createElement('page-field');
    document.body.append(component);
    return component.attachShadow({ mode }).appendChild(document.createElement('input'));
  }

  it.each([
    ['/', {}],
    ['i', {}],
    ['z', { ctrlKey: true }],
  ])('gets the key %s', async (key, modifiers) => {
    expect(await press({ key, ...modifiers }, pageField('open'))).toBe(false);
  });

  it.each(['open', 'closed'] as const)(
    'gets "#" with Option+3 on a UK Mac, with the shadow root %s',
    async (mode) => {
      expect(await press({ key: '#', code: 'Digit3', altKey: true }, pageField(mode))).toBe(false);
      expect(dock()).toBeNull();
    },
  );
});

describe('the arrow keys on the tab strip', () => {
  const tab = () => document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')!;

  it('switch to the next tab', async () => {
    const before = tab().textContent;
    expect(await press({ key: 'ArrowRight' }, tab())).toBe(true);
    expect(tab().textContent).not.toBe(before);
    expect(document.activeElement).toBe(tab());
  });

  it.each(['altKey', 'ctrlKey', 'metaKey'])(
    'leave a combination with %s to the browser',
    async (modifier) => {
      const before = tab().textContent;
      expect(await press({ key: 'ArrowRight', [modifier]: true }, tab())).toBe(false);
      expect(tab().textContent).toBe(before);
    },
  );
});
