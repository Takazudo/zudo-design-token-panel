import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vite-plus/test';
import {
  DEFAULT_STORAGE_PREFIX,
  DEFAULT_TOGGLE_EVENT,
  EAGER_LOAD_GATE_STATE_FAMILY,
  READABLE_STATE_KEY_SUFFIXES,
  resolveToggleEventName,
} from '../constants';

describe('constants', () => {
  it('resolves the default event for an omitted prefix', () => {
    expect(resolveToggleEventName({})).toBe(DEFAULT_TOGGLE_EVENT);
  });

  it('keeps the default event and ignores a configured override', () => {
    expect(
      resolveToggleEventName({
        storagePrefix: DEFAULT_STORAGE_PREFIX,
        toggleEvent: 'host:toggle',
      }),
    ).toBe(DEFAULT_TOGGLE_EVENT);
  });

  it('derives an event for a custom prefix when no override is supplied', () => {
    expect(resolveToggleEventName({ storagePrefix: 'custom-panel' })).toBe(
      'toggle-custom-panel',
    );
  });

  it('honors an explicit custom event, including an empty string', () => {
    expect(
      resolveToggleEventName({ storagePrefix: 'custom-panel', toggleEvent: 'host:toggle' }),
    ).toBe('host:toggle');
    expect(resolveToggleEventName({ storagePrefix: 'custom-panel', toggleEvent: '' })).toBe('');
  });

  it('publishes exactly the state-key suffixes the loader can read', () => {
    expect(READABLE_STATE_KEY_SUFFIXES).toEqual({
      v1: '-state',
      v2: '-state-v2',
      v3: '-state-v3',
      v4: '-state-v4',
    });
    const { matchesKey } = EAGER_LOAD_GATE_STATE_FAMILY;
    for (const suffix of Object.values(READABLE_STATE_KEY_SUFFIXES)) {
      expect(matchesKey('literal.[prefix]+', 'literal.[prefix]+' + suffix)).toBe(true);
    }
    expect(matchesKey('literal.[prefix]+', 'literal.[prefix]+-state-v9')).toBe(false);
    expect(matchesKey('literal.[prefix]+', 'literalXprefixY-state-v4')).toBe(false);
  });

  it('has no imports so it remains a leaf module', () => {
    const source = readFileSync(new URL('../constants.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/^\s*import\b/m);
  });
});
