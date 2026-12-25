// @vitest-environment jsdom
/** The Inspect editor writes and shows the unit of the current value. */
/** @jsxImportSource @takazudo/zfb/zudo-react */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { signal } from '@takazudo/zfb/zudo-react';
import type { ElementInspectController } from '../element-inspect/element-inspect-context';
import { ElementInspectView } from '../element-inspect/element-inspect-view';
import type { TokenControllerRegistry } from '../tabs/flat/token-controller';
import { tokenAddressKey } from '../tabs/flat/types';
import type { TierItem, TierValueKind } from '../tokens/tier-model';
import { act, renderZr, unmountZrIn } from '../zr/test-utils';
import { flushEffects } from './_test-helpers';

let container: HTMLDivElement;
let inspected: HTMLDivElement;

beforeEach(() => {
  container = document.createElement('div');
  inspected = document.createElement('div');
  document.body.append(container, inspected);
});

afterEach(() => {
  act(() => unmountZrIn(container));
  container.remove();
  inspected.remove();
});

/** Mount the Inspect view with one matched token whose stored value is `value`. */
async function mountToken(type: TierValueKind, value: string) {
  const item: TierItem = { id: 'token', cssVar: '--token', label: 'Token', default: '1rem', type };
  const address = { tabId: 'spacing', tierId: 'raw', itemId: item.id };
  const tier = { id: 'raw', label: 'Raw', items: [item] };
  const tab = { id: 'spacing', label: 'Spacing', tiers: [tier] };
  const registry = (stored: string): TokenControllerRegistry => ({
    entries: new Map([
      [tokenAddressKey(address), { address, tab, tier, item, value: stored, kind: type.kind }],
    ]),
    setValue: (_address, next) => {
      written.push(next);
      tokens.value = registry(next);
    },
    deleteValue: vi.fn(),
  });
  const written: string[] = [];
  const tokens = signal(registry(value));
  const inspect = {
    armed: signal(false),
    pinned: signal<Element | null>(inspected),
    result: signal({
      own: [
        {
          property: 'padding-top',
          matches: [
            {
              property: 'padding-top',
              cssVar: item.cssVar,
              expression: `var(${item.cssVar})`,
              selector: '.x',
              addresses: [address],
              kind: type.kind,
              changedProperties: ['padding-top'],
              confirmed: true,
            },
          ],
        },
      ],
      inherited: [],
      warnings: [],
    }),
    tokens,
    arm: vi.fn(),
    disarm: vi.fn(),
    toggle: vi.fn(),
    pin: vi.fn(),
    clear: vi.fn(),
  } as unknown as ElementInspectController;
  act(() => {
    renderZr(
      () => <ElementInspectView inspect={inspect} onJumpToColorTab={() => undefined} />,
      container,
    );
  });
  await flushEffects();
  return {
    written,
    store: async (next: string) => {
      act(() => {
        tokens.value = registry(next);
      });
      await flushEffects();
    },
    type: async (text: string) => {
      const input = container.querySelector<HTMLInputElement>(
        '.tokenpanel-element-inspect-number-input',
      )!;
      input.value = text;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await flushEffects();
    },
    shown: () => ({
      number: container.querySelector<HTMLInputElement>('.tokenpanel-element-inspect-number-input')!
        .value,
      unit: container.querySelector('.tokenpanel-element-inspect-unit')?.textContent ?? null,
    }),
  };
}

const REM_OR_PX: TierValueKind = { kind: 'length', step: 1, unit: 'rem', units: ['rem', 'px'] };

describe('Inspect editor units', () => {
  it('keeps the current unit after unit cycling', async () => {
    const row = await mountToken(REM_OR_PX, '16px');
    await row.type('17');
    expect(row.written).toEqual(['17px']);
    expect(row.shown()).toEqual({ number: '17', unit: 'px' });
  });

  it('keeps the unit of a number token', async () => {
    const row = await mountToken({ kind: 'number', step: 1, unit: 'ms' }, '120ms');
    await row.type('17');
    expect(row.written).toEqual(['17ms']);
    expect(row.shown()).toEqual({ number: '17', unit: 'ms' });
  });

  it.each<[string, TierValueKind, string, string]>([
    ['length', { kind: 'length', step: 1, unit: 'rem' }, '16px', '17px'],
    ['number', { kind: 'number', step: 1, unit: 's' }, '120ms', '17ms'],
  ])(
    'keeps a stored unit that a %s token does not declare',
    async (_kind, type, stored, expected) => {
      const row = await mountToken(type, stored);
      await row.type('17');
      expect(row.written).toEqual([expected]);
      expect(row.shown()).toEqual({ number: '17', unit: expected.slice(2) });
    },
  );

  it('falls back to the manifest for a stored value without a unit', async () => {
    const row = await mountToken(REM_OR_PX, '16');
    expect(row.shown()).toEqual({ number: '16', unit: 'rem' });
    await row.type('17');
    expect(row.written).toEqual(['17rem']);
  });

  it('follows a unit that is cycled elsewhere while the row is open', async () => {
    const row = await mountToken(REM_OR_PX, '1rem');
    expect(row.shown()).toEqual({ number: '1', unit: 'rem' });
    await row.store('1px');
    expect(row.shown()).toEqual({ number: '1', unit: 'px' });
    await row.type('2');
    expect(row.written).toEqual(['2px']);
  });

  it('writes a bare number for a token without a unit', async () => {
    const row = await mountToken({ kind: 'number', step: 0.1 }, '1.5');
    await row.type('1.6');
    expect(row.written).toEqual(['1.6']);
    expect(row.shown()).toEqual({ number: '1.6', unit: null });
  });
});
