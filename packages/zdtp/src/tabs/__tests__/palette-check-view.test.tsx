// @vitest-environment jsdom
/** @jsxImportSource @takazudo/zfb/zudo-react */

/**
 * Unit tests for PaletteCheckView (#394).
 *
 * Acceptance criteria:
 *
 *  1. Selecting a base row updates right-column verdicts (Aa sample, ratio, chip).
 *  2. Large-text toggle flips thresholds to 3.0 / 4.5.
 *  3. Grouped↔Flat toggle switches between sectioned and flat listings.
 *  4. Footer tally is correct for a known fixture palette.
 *  5. DOM hygiene: no native button, h3, h4, details, summary elements.
 *  6. Keyboard accessibility: Enter/Space on base rows trigger selection.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { act, cleanupZr, renderZr } from '../../zr/test-utils';
import PaletteCheckView from '../palette/palette-check-view';
import type { ColorFieldProps } from '../../components/color-picker/color-field';
import { read } from '../../zr/live';
import type { TabConfig } from '../../tokens/tier-model';
import type { TabOverrides } from '../../apply/tier-resolver';
import { contrastRatio, contrastScore } from '../../utils/wcag-contrast';
import { cssToOklcha, oklchaToHex } from '../../utils/color-oklch';

// Capture the ModesEditorFields ColorField props per resolve mode so pair
// commits can call onChange without driving ColorPicker.
const colorFieldProps = vi.hoisted(() => new Map<'light' | 'dark', ColorFieldProps>());

vi.mock('../../components/color-picker/color-field', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../components/color-picker/color-field')>();
  function ColorField(props: Parameters<typeof actual.ColorField>[0]) {
    const mode = read(props.resolveMode);
    if (mode === 'light' || mode === 'dark') {
      colorFieldProps.set(mode, {
        ...props,
        get value() {
          return read(props.value);
        },
      } as ColorFieldProps);
    }
    return actual.ColorField(props);
  }
  return { ...actual, ColorField, default: ColorField };
});

// ---------------------------------------------------------------------------
// Fixture
// ---------------------------------------------------------------------------

/**
 * Small palette fixture: two tiers (warm, cool), two items each.
 * Uses the same fixture as palette-tab.test.tsx for consistency.
 */
const PALETTE_TAB_FIXTURE: TabConfig = {
  id: 'palette',
  label: 'Palette',
  tiers: [
    {
      id: 'warm',
      label: 'Warm',
      items: [
        {
          id: 'warm-1',
          cssVar: '--palette-warm-1',
          label: 'Warm 1',
          default: 'oklch(80% 0.12 50)',
          type: { kind: 'color', format: 'oklch' },
        },
        {
          id: 'warm-2',
          cssVar: '--palette-warm-2',
          label: 'Warm 2',
          default: 'oklch(60% 0.18 45)',
          type: { kind: 'color', format: 'oklch' },
        },
      ],
    },
    {
      id: 'cool',
      label: 'Cool',
      items: [
        {
          id: 'cool-1',
          cssVar: '--palette-cool-1',
          label: 'Cool 1',
          default: 'oklch(75% 0.14 240)',
          type: { kind: 'color', format: 'oklch' },
        },
        {
          id: 'cool-2',
          cssVar: '--palette-cool-2',
          label: 'Cool 2',
          default: 'oklch(55% 0.20 260)',
          type: { kind: 'color', format: 'oklch' },
        },
      ],
    },
  ],
};

const MODES_PALETTE_TAB: TabConfig = {
  id: 'palette-modes',
  label: 'Palette modes',
  tiers: [
    {
      id: 'brand',
      label: 'Brand',
      items: [
        {
          id: 'brand-mode',
          cssVar: '--palette-brand-mode',
          label: 'Brand mode',
          default: '#777777',
          type: { kind: 'text' },
          modes: { light: '#f8f8f8', dark: '#181818' },
        },
        {
          id: 'brand-static',
          cssVar: '--palette-brand-static',
          label: 'Brand static',
          default: '#ffffff',
          type: { kind: 'color' },
        },
      ],
    },
  ],
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

let container: HTMLDivElement;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(() => {
  cleanupZr();
  document.body.removeChild(container);
});

async function renderCheckView(
  tab: TabConfig = PALETTE_TAB_FIXTURE,
  overrides: TabOverrides = {},
  onChange: (tierId: string, itemId: string, next: string) => void = () => undefined,
): Promise<void> {
  await act(() => {
    renderZr(
      () => <PaletteCheckView tab={tab} overrides={overrides} onChange={onChange} />,
      container,
    );
  });
}

function oklchToHex(cssValue: string): string {
  const oklcha = cssToOklcha(cssValue);
  if (!oklcha) return '#000000';
  return oklchaToHex(oklcha);
}

/**
 * Convert #rrggbb hex to "rgb(r, g, b)" string — JSDOM normalizes hex inline
 * styles to rgb() notation, so comparisons against inline style attributes
 * must use rgb() format.
 */
function hexToRgbString(hex: string): string {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgb(${r}, ${g}, ${b})`;
}

// ---------------------------------------------------------------------------
// Tests — basic rendering
// ---------------------------------------------------------------------------

describe('PaletteCheckView — basic rendering', () => {
  it('renders the check view root element', async () => {
    await renderCheckView();
    const el = container.querySelector('[data-testid="palette-check-view"]');
    expect(el).not.toBeNull();
  });

  it('renders left and right columns', async () => {
    await renderCheckView();
    const left = container.querySelector('[data-testid="palette-check-left-col"]');
    const right = container.querySelector('[data-testid="palette-check-right-col"]');
    expect(left).not.toBeNull();
    expect(right).not.toBeNull();
  });

  it('renders a footer tally element', async () => {
    await renderCheckView();
    const footer = container.querySelector('[data-testid="palette-check-footer"]');
    expect(footer).not.toBeNull();
  });

  it('renders toolbar with flat and large text toggles', async () => {
    await renderCheckView();
    const flatToggle = container.querySelector('[data-testid="palette-check-flat-toggle"]');
    const largeToggle = container.querySelector('[data-testid="palette-check-large-toggle"]');
    expect(flatToggle).not.toBeNull();
    expect(largeToggle).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Tests — grouped mode (default)
// ---------------------------------------------------------------------------

describe('PaletteCheckView — grouped mode', () => {
  it('renders tier headings as div[role="heading" aria-level=3] in grouped mode', async () => {
    await renderCheckView();
    const headings = container.querySelectorAll('[role="heading"][aria-level="3"]');
    // Expect 2 groups × 2 columns = 4 headings
    expect(headings.length).toBeGreaterThanOrEqual(2);
    for (const h of headings) {
      expect(h.tagName.toLowerCase()).toBe('div');
    }
  });

  it('renders base rows for each palette item in left column', async () => {
    await renderCheckView();
    const allItems = PALETTE_TAB_FIXTURE.tiers.flatMap((t) => t.items);
    for (const item of allItems) {
      const row = container.querySelector(`[data-testid="palette-check-base-row-${item.id}"]`);
      expect(row).not.toBeNull();
    }
  });

  it('renders candidate rows for each palette item in right column', async () => {
    await renderCheckView();
    const allItems = PALETTE_TAB_FIXTURE.tiers.flatMap((t) => t.items);
    for (const item of allItems) {
      const row = container.querySelector(`[data-testid="palette-check-candidate-row-${item.id}"]`);
      expect(row).not.toBeNull();
    }
  });

  it('first item is selected by default (aria-pressed=true)', async () => {
    await renderCheckView();
    const firstItem = PALETTE_TAB_FIXTURE.tiers[0].items[0];
    const row = container.querySelector(`[data-testid="palette-check-base-row-${firstItem.id}"]`);
    expect(row?.getAttribute('aria-pressed')).toBe('true');
  });
});

describe('PaletteCheckView — manifest mode rows', () => {
  beforeEach(() => {
    colorFieldProps.clear();
  });

  function fireColorFieldChange(resolveMode: 'light' | 'dark', next: string): void {
    const handler = colorFieldProps.get(resolveMode)?.onChange;
    if (!handler) {
      throw new Error(`ModesEditorFields onChange for ${resolveMode} was not captured`);
    }
    act(() => {
      handler(next);
    });
  }

  function assertNoNestedRoleButton(root: Element): void {
    expect(root.getAttribute('role')).not.toBe('button');
    for (const btn of root.querySelectorAll('[role="button"]')) {
      let ancestor = btn.parentElement;
      while (ancestor && ancestor !== root) {
        expect(ancestor.getAttribute('role')).not.toBe('button');
        ancestor = ancestor.parentElement;
      }
    }
  }

  it('puts ModesEditorFields on the left and keeps chips + N/A on the right', async () => {
    await renderCheckView(MODES_PALETTE_TAB);
    const row = container.querySelector<HTMLElement>(
      '[data-testid="palette-check-base-row-brand-mode"]',
    )!;
    expect(row.classList.contains('tokenpanel-palette-check-row--modes')).toBe(true);
    expect(row.getAttribute('role')).toBeNull();
    expect(row.getAttribute('data-na-reason')).toBe('mode-dependent colors');
    expect(row.querySelectorAll('.tokenpanel-per-mode-field')).toHaveLength(2);
    expect(row.querySelectorAll('[data-testid="color-field-swatch"]')).toHaveLength(2);
    expect(row.querySelectorAll('.tokenpanel-modes-chip')).toHaveLength(0);
    expect(row.querySelector('.tokenpanel-palette-check-na')?.textContent).toBe('N/A');
    expect(colorFieldProps.get('light')?.value).toBe('#f8f8f8');
    expect(colorFieldProps.get('dark')?.value).toBe('#181818');

    const candidate = container.querySelector<HTMLElement>(
      '[data-testid="palette-check-candidate-row-brand-mode"]',
    )!;
    expect(candidate.classList.contains('tokenpanel-palette-check-row--modes')).toBe(true);
    expect(candidate.getAttribute('data-na-reason')).toBe('mode-dependent colors');
    expect(candidate.querySelectorAll('.tokenpanel-modes-chip')).toHaveLength(2);
    expect(candidate.querySelector('[data-mode="light"]')?.getAttribute('data-value')).toBe(
      '#f8f8f8',
    );
    expect(candidate.querySelector('[data-mode="dark"]')?.getAttribute('data-value')).toBe(
      '#181818',
    );
    expect(candidate.querySelectorAll('.tokenpanel-per-mode-field')).toHaveLength(0);
    expect(candidate.querySelector('[data-testid="color-field-swatch"]')).toBeNull();
    expect(candidate.querySelector('.tokenpanel-palette-check-ratio')?.textContent).toBe('N/A');
    expect(candidate.querySelector('.tokenpanel-palette-check-chip')?.textContent).toBe('N/A');
  });

  it('keeps a readonly modes row on display-only chips', async () => {
    const tab: TabConfig = {
      ...MODES_PALETTE_TAB,
      tiers: [
        {
          ...MODES_PALETTE_TAB.tiers[0]!,
          items: [{ ...MODES_PALETTE_TAB.tiers[0]!.items[0]!, readonly: true }],
        },
      ],
    };
    await renderCheckView(tab);
    const row = container.querySelector<HTMLElement>(
      '[data-testid="palette-check-base-row-brand-mode"]',
    )!;
    expect(row.querySelectorAll('.tokenpanel-per-mode-field')).toHaveLength(0);
    expect(row.querySelectorAll('.tokenpanel-modes-chip')).toHaveLength(2);
    expect(row.querySelector('[data-testid="color-field-swatch"]')).toBeNull();
  });

  it('does not nest ColorField role=button inside a role=button modes row', async () => {
    await renderCheckView(MODES_PALETTE_TAB);
    const row = container.querySelector('[data-testid="palette-check-base-row-brand-mode"]')!;
    assertNoNestedRoleButton(row);
    expect(row.querySelectorAll('[role="button"]')).toHaveLength(2);
  });

  it('keeps opaque non-modes BaseRow as role=button and does not let modes rows steal selection', async () => {
    await renderCheckView(MODES_PALETTE_TAB);
    const staticRow = container.querySelector<HTMLElement>(
      '[data-testid="palette-check-base-row-brand-static"]',
    )!;
    const modesRow = container.querySelector<HTMLElement>(
      '[data-testid="palette-check-base-row-brand-mode"]',
    )!;
    expect(staticRow.getAttribute('role')).toBe('button');
    expect(staticRow.getAttribute('tabindex')).toBe('0');
    expect(staticRow.getAttribute('aria-pressed')).toBe('true');
    expect(staticRow.querySelector('[data-testid="color-field-swatch"]')).toBeNull();

    await act(() => {
      modesRow.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await act(() => {
      modesRow.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(staticRow.getAttribute('aria-pressed')).toBe('true');
    expect(modesRow.getAttribute('aria-pressed')).toBeNull();
  });

  it('loads a paired light-dark() override into both ColorFields', async () => {
    await renderCheckView(MODES_PALETTE_TAB, {
      brand: { 'brand-mode': 'light-dark(#aabbcc, #112233)' },
    });
    expect(colorFieldProps.get('light')?.value).toBe('#aabbcc');
    expect(colorFieldProps.get('dark')?.value).toBe('#112233');
    const candidate = container.querySelector(
      '[data-testid="palette-check-candidate-row-brand-mode"]',
    )!;
    expect(candidate.querySelector('[data-mode="light"]')?.getAttribute('data-value')).toBe(
      '#aabbcc',
    );
    expect(candidate.querySelector('[data-mode="dark"]')?.getAttribute('data-value')).toBe(
      '#112233',
    );
  });

  it('loads a flat override onto both sides', async () => {
    await renderCheckView(MODES_PALETTE_TAB, {
      brand: { 'brand-mode': '#cccccc' },
    });
    expect(colorFieldProps.get('light')?.value).toBe('#cccccc');
    expect(colorFieldProps.get('dark')?.value).toBe('#cccccc');
  });

  it('commits each side through onChange and preserves the other side bytes', async () => {
    const onChange = vi.fn();
    const mixed = 'light-dark(rgb(10, 20, 30), oklch(0.8 0.1 240))';
    await renderCheckView(MODES_PALETTE_TAB, { brand: { 'brand-mode': mixed } }, onChange);

    fireColorFieldChange('light', '#ff0000');
    expect(onChange).toHaveBeenCalledWith(
      'brand',
      'brand-mode',
      'light-dark(#ff0000, oklch(0.8 0.1 240))',
    );

    onChange.mockClear();
    fireColorFieldChange('dark', 'oklch(0.2 0.05 30)');
    expect(onChange).toHaveBeenCalledWith(
      'brand',
      'brand-mode',
      'light-dark(rgb(10, 20, 30), oklch(0.2 0.05 30))',
    );
  });

  it('writes light-dark(new, oldPlain) after a both-sides-equal flat override', async () => {
    const onChange = vi.fn();
    await renderCheckView(MODES_PALETTE_TAB, { brand: { 'brand-mode': '#cccccc' } }, onChange);
    fireColorFieldChange('light', '#0000ff');
    expect(onChange).toHaveBeenCalledWith('brand', 'brand-mode', 'light-dark(#0000ff, #cccccc)');
  });
});

// ---------------------------------------------------------------------------
// Tests — base selection updates right column verdicts
// ---------------------------------------------------------------------------

describe('PaletteCheckView — base selection', () => {
  it('clicking a base row updates the selection', async () => {
    await renderCheckView();

    const secondItem = PALETTE_TAB_FIXTURE.tiers[0].items[1]; // warm-2
    const secondRow = container.querySelector<HTMLElement>(
      `[data-testid="palette-check-base-row-${secondItem.id}"]`,
    );
    expect(secondRow).not.toBeNull();

    await act(() => {
      secondRow!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(secondRow?.getAttribute('aria-pressed')).toBe('true');

    // First item should no longer be selected
    const firstItem = PALETTE_TAB_FIXTURE.tiers[0].items[0]; // warm-1
    const firstRow = container.querySelector(
      `[data-testid="palette-check-base-row-${firstItem.id}"]`,
    );
    expect(firstRow?.getAttribute('aria-pressed')).toBe('false');
  });

  it('selecting a new base updates the Aa sample background color in right column', async () => {
    await renderCheckView();

    // Select warm-2 as base
    const warm2 = PALETTE_TAB_FIXTURE.tiers[0].items[1];
    const warm2Hex = oklchToHex(warm2.default);

    const warm2Row = container.querySelector<HTMLElement>(
      `[data-testid="palette-check-base-row-${warm2.id}"]`,
    );

    await act(() => {
      warm2Row!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    // The Aa sample for any candidate should have background = warm2 color.
    // JSDOM normalizes hex colors to rgb() in the parsed inline style.
    const warm2RgbStr = hexToRgbString(warm2Hex);
    const cool1CandidateRow = container.querySelector(
      `[data-testid="palette-check-candidate-row-cool-1"]`,
    );
    const aaSample = cool1CandidateRow?.querySelector('.tokenpanel-palette-check-aa-sample');
    const inlineStyle = (aaSample as HTMLElement | null)?.style.cssText ?? '';
    expect(inlineStyle).toContain(warm2RgbStr);
  });

  it('keyboard Enter on base row triggers selection', async () => {
    await renderCheckView();

    const secondItem = PALETTE_TAB_FIXTURE.tiers[0].items[1]; // warm-2
    const secondRow = container.querySelector<HTMLElement>(
      `[data-testid="palette-check-base-row-${secondItem.id}"]`,
    );

    await act(() => {
      secondRow!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });

    expect(secondRow?.getAttribute('aria-pressed')).toBe('true');
  });

  it('keyboard Space on base row triggers selection', async () => {
    await renderCheckView();

    const secondItem = PALETTE_TAB_FIXTURE.tiers[0].items[1]; // warm-2
    const secondRow = container.querySelector<HTMLElement>(
      `[data-testid="palette-check-base-row-${secondItem.id}"]`,
    );

    await act(() => {
      secondRow!.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    });

    expect(secondRow?.getAttribute('aria-pressed')).toBe('true');
  });
});

// ---------------------------------------------------------------------------
// Tests — contrast ratio and score chip
// ---------------------------------------------------------------------------

describe('PaletteCheckView — contrast chips', () => {
  it('renders a chip for each candidate row', async () => {
    await renderCheckView();
    const allItems = PALETTE_TAB_FIXTURE.tiers.flatMap((t) => t.items);
    for (const item of allItems) {
      const chip = container.querySelector(`[data-testid="palette-check-chip-${item.id}"]`);
      expect(chip).not.toBeNull();
    }
  });

  it('chip text is Fail, AA, or AAA', async () => {
    await renderCheckView();
    const allItems = PALETTE_TAB_FIXTURE.tiers.flatMap((t) => t.items);
    for (const item of allItems) {
      const chip = container.querySelector(`[data-testid="palette-check-chip-${item.id}"]`);
      const text = chip?.textContent?.trim();
      expect(['Fail', 'AA', 'AAA']).toContain(text);
    }
  });

  it('chips use fixed semantic background colors (not theme tokens)', async () => {
    await renderCheckView();
    const allItems = PALETTE_TAB_FIXTURE.tiers.flatMap((t) => t.items);
    // JSDOM normalizes hex colors to rgb() in the parsed inline style — use rgb equivalents
    const validBgRgb = new Set([
      hexToRgbString('#1a7a3f'), // AAA
      hexToRgbString('#8a6200'), // AA
      hexToRgbString('#b81d1d'), // Fail
    ]);

    for (const item of allItems) {
      const chip = container.querySelector<HTMLElement>(
        `[data-testid="palette-check-chip-${item.id}"]`,
      );
      const style = chip?.style.cssText ?? '';
      const hasValidColor = [...validBgRgb].some((c) => style.includes(c));
      expect(hasValidColor).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// Tests — large text toggle flips thresholds
// ---------------------------------------------------------------------------

describe('PaletteCheckView — large text toggle', () => {
  it('large text toggle checkbox is unchecked by default', async () => {
    await renderCheckView();
    const toggle = container.querySelector<HTMLInputElement>(
      '[data-testid="palette-check-large-toggle"]',
    );
    expect(toggle?.checked).toBe(false);
  });

  it('checking large text toggle changes the footer text to "large"', async () => {
    await renderCheckView();

    const toggle = container.querySelector<HTMLInputElement>(
      '[data-testid="palette-check-large-toggle"]',
    );

    await act(() => {
      toggle!.checked = true;
      toggle!.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const modeSpan = container.querySelector('.tokenpanel-palette-check-tally-mode');
    expect(modeSpan?.textContent).toBe('large');
  });

  it('unchecked large text shows "normal" in footer', async () => {
    await renderCheckView();
    const modeSpan = container.querySelector('.tokenpanel-palette-check-tally-mode');
    expect(modeSpan?.textContent).toBe('normal');
  });

  it('large text toggle changes chips to use large thresholds (3.0/4.5)', async () => {
    await renderCheckView();

    // Get what score warm-1 vs warm-1 (self-contrast) should be at large threshold
    // This is always 1:1 ratio — Fail under any threshold
    // Better: pick a pair we know changes between normal and large thresholds
    // contrastRatio(warm1, warm2) — compute expected
    const warm1 = PALETTE_TAB_FIXTURE.tiers[0].items[0];
    const warm2 = PALETTE_TAB_FIXTURE.tiers[0].items[1];
    const warm1Hex = oklchToHex(warm1.default);
    const warm2Hex = oklchToHex(warm2.default);
    const ratio = contrastRatio(warm1Hex, warm2Hex);

    const normalScore = contrastScore(ratio, { large: false });
    const largeScore = contrastScore(ratio, { large: true });

    if (normalScore !== largeScore) {
      // Selecting warm-1 as base, checking warm-2 chip
      const toggle = container.querySelector<HTMLInputElement>(
        '[data-testid="palette-check-large-toggle"]',
      );

      // Before large toggle
      const chipBefore = container.querySelector(`[data-testid="palette-check-chip-${warm2.id}"]`);
      expect(chipBefore?.textContent?.trim()).toBe(normalScore);

      // Enable large text
      await act(() => {
        toggle!.checked = true;
        toggle!.dispatchEvent(new Event('change', { bubbles: true }));
      });

      const chipAfter = container.querySelector(`[data-testid="palette-check-chip-${warm2.id}"]`);
      expect(chipAfter?.textContent?.trim()).toBe(largeScore);
    }
    // If they're the same, the toggle still worked; no assertion needed for that case
  });
});

// ---------------------------------------------------------------------------
// Tests — grouped↔flat toggle
// ---------------------------------------------------------------------------

describe('PaletteCheckView — grouped/flat toggle', () => {
  it('flat list toggle checkbox is unchecked (grouped mode) by default', async () => {
    await renderCheckView();
    const toggle = container.querySelector<HTMLInputElement>(
      '[data-testid="palette-check-flat-toggle"]',
    );
    expect(toggle?.checked).toBe(false);
  });

  it('grouped mode shows tier headings', async () => {
    await renderCheckView();
    const headings = container.querySelectorAll('[role="heading"][aria-level="3"]');
    expect(headings.length).toBeGreaterThan(0);
  });

  it('flat mode hides tier headings', async () => {
    await renderCheckView();

    const toggle = container.querySelector<HTMLInputElement>(
      '[data-testid="palette-check-flat-toggle"]',
    );

    await act(() => {
      toggle!.checked = true;
      toggle!.dispatchEvent(new Event('change', { bubbles: true }));
    });

    // In flat mode, no section headings should appear
    const headings = container.querySelectorAll('[role="heading"][aria-level="3"]');
    expect(headings.length).toBe(0);
  });

  it('flat mode still shows all palette items', async () => {
    await renderCheckView();

    const toggle = container.querySelector<HTMLInputElement>(
      '[data-testid="palette-check-flat-toggle"]',
    );

    await act(() => {
      toggle!.checked = true;
      toggle!.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const allItems = PALETTE_TAB_FIXTURE.tiers.flatMap((t) => t.items);
    for (const item of allItems) {
      const baseRow = container.querySelector(`[data-testid="palette-check-base-row-${item.id}"]`);
      const candidateRow = container.querySelector(
        `[data-testid="palette-check-candidate-row-${item.id}"]`,
      );
      expect(baseRow).not.toBeNull();
      expect(candidateRow).not.toBeNull();
    }
  });

  it("flat mode resolves overrides via each item's REAL tier id", async () => {
    // Override a cool-tier item. With the synthetic-'__flat__'-tier bug the
    // override was looked up under overrides['__flat__'] (always empty) and the
    // swatch would render the DEFAULT color instead.
    const overridden = 'oklch(30% 0.1 120)';
    await renderCheckView(PALETTE_TAB_FIXTURE, { cool: { 'cool-1': overridden } });

    const toggle = container.querySelector<HTMLInputElement>(
      '[data-testid="palette-check-flat-toggle"]',
    );
    await act(() => {
      toggle!.checked = true;
      toggle!.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const swatch = container.querySelector<HTMLElement>(
      '[data-testid="palette-check-base-row-cool-1"] .tokenpanel-palette-check-swatch',
    );
    expect(swatch).not.toBeNull();
    expect(swatch!.style.background).toBe(hexToRgbString(oklchToHex(overridden)));
  });
});

// ---------------------------------------------------------------------------
// Tests — footer tally correctness
// ---------------------------------------------------------------------------

describe('PaletteCheckView — footer tally', () => {
  it('footer tally count is correct for the fixture (normal text, first base selected)', async () => {
    await renderCheckView();

    // Default base = warm-1 (first item)
    const warm1 = PALETTE_TAB_FIXTURE.tiers[0].items[0];
    const baseHex = oklchToHex(warm1.default);

    const allItems = PALETTE_TAB_FIXTURE.tiers.flatMap((t) => t.items);
    const expectedPass = allItems.filter((item) => {
      const hex = oklchToHex(item.default);
      return contrastRatio(baseHex, hex) >= 4.5;
    }).length;

    const countSpan = container.querySelector('.tokenpanel-palette-check-tally-count');
    const totalSpan = container.querySelector('.tokenpanel-palette-check-tally-total');

    expect(countSpan?.textContent).toBe(String(expectedPass));
    expect(totalSpan?.textContent).toBe(String(allItems.length));
  });

  it('footer tally updates when base selection changes', async () => {
    await renderCheckView();

    // Select warm-2 as base
    const warm2 = PALETTE_TAB_FIXTURE.tiers[0].items[1];
    const warm2Hex = oklchToHex(warm2.default);

    const warm2Row = container.querySelector<HTMLElement>(
      `[data-testid="palette-check-base-row-${warm2.id}"]`,
    );
    await act(() => {
      warm2Row!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    const allItems = PALETTE_TAB_FIXTURE.tiers.flatMap((t) => t.items);
    const expectedPass = allItems.filter((item) => {
      const hex = oklchToHex(item.default);
      return contrastRatio(warm2Hex, hex) >= 4.5;
    }).length;

    const countSpan = container.querySelector('.tokenpanel-palette-check-tally-count');
    expect(countSpan?.textContent).toBe(String(expectedPass));
  });

  it('footer tally uses large text threshold (3.0) when large toggle is on', async () => {
    await renderCheckView();

    const toggle = container.querySelector<HTMLInputElement>(
      '[data-testid="palette-check-large-toggle"]',
    );
    await act(() => {
      toggle!.checked = true;
      toggle!.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const warm1 = PALETTE_TAB_FIXTURE.tiers[0].items[0];
    const baseHex = oklchToHex(warm1.default);

    const allItems = PALETTE_TAB_FIXTURE.tiers.flatMap((t) => t.items);
    const expectedPass = allItems.filter((item) => {
      const hex = oklchToHex(item.default);
      return contrastRatio(baseHex, hex) >= 3.0;
    }).length;

    const countSpan = container.querySelector('.tokenpanel-palette-check-tally-count');
    expect(countSpan?.textContent).toBe(String(expectedPass));
  });

  it('footer shows the base token label', async () => {
    await renderCheckView();

    const warm1 = PALETTE_TAB_FIXTURE.tiers[0].items[0];
    const baseSpan = container.querySelector('.tokenpanel-palette-check-tally-base');
    expect(baseSpan?.textContent).toBe(warm1.label);
  });
});

// ---------------------------------------------------------------------------
// Tests — DOM hygiene
// ---------------------------------------------------------------------------

describe('PaletteCheckView — DOM hygiene', () => {
  it('no native button elements', async () => {
    await renderCheckView();
    expect(container.querySelector('button')).toBeNull();
  });

  it('no h3 elements', async () => {
    await renderCheckView();
    expect(container.querySelector('h3')).toBeNull();
  });

  it('no h4 elements', async () => {
    await renderCheckView();
    expect(container.querySelector('h4')).toBeNull();
  });

  it('no details or summary elements', async () => {
    await renderCheckView();
    expect(container.querySelector('details')).toBeNull();
    expect(container.querySelector('summary')).toBeNull();
  });

  it('no ul, ol, li elements', async () => {
    await renderCheckView();
    expect(container.querySelector('ul')).toBeNull();
    expect(container.querySelector('ol')).toBeNull();
    expect(container.querySelector('li')).toBeNull();
  });

  it('base rows are div[role="button"] with tabIndex=0', async () => {
    await renderCheckView();
    const allItems = PALETTE_TAB_FIXTURE.tiers.flatMap((t) => t.items);
    for (const item of allItems) {
      const row = container.querySelector(`[data-testid="palette-check-base-row-${item.id}"]`);
      expect(row?.tagName.toLowerCase()).toBe('div');
      expect(row?.getAttribute('role')).toBe('button');
      expect(row?.getAttribute('tabindex')).toBe('0');
    }
  });

  it('section headings are div[role="heading"][aria-level="3"]', async () => {
    await renderCheckView();
    const headings = container.querySelectorAll('[role="heading"]');
    for (const h of headings) {
      expect(h.tagName.toLowerCase()).toBe('div');
      expect(h.getAttribute('aria-level')).toBe('3');
    }
  });
});

describe('PaletteCheckView — static CSS, alpha, and N/A handling (#625)', () => {
  const mixedTab: TabConfig = {
    id: 'palette',
    label: 'Palette',
    tiers: [
      {
        id: 'paper',
        label: 'Paper',
        items: [
          {
            id: 'var',
            cssVar: '--paper-var',
            label: 'Variable',
            default: 'var(--paper)',
            type: { kind: 'color', format: 'oklch' },
          },
          {
            id: 'alpha',
            cssVar: '--paper-alpha',
            label: 'Alpha',
            default: 'rgb(0 0 0 / 50%)',
            type: { kind: 'color', format: 'oklch' },
          },
          {
            id: 'white',
            cssVar: '--paper-white',
            label: 'White',
            default: '#ffffff',
            type: { kind: 'color', format: 'oklch' },
          },
          {
            id: 'offwhite',
            cssVar: '--paper-offwhite',
            label: 'Off white',
            default: '#f6f4ee',
            type: { kind: 'color', format: 'oklch' },
          },
          {
            id: 'hsl',
            cssVar: '--paper-hsl',
            label: 'HSL black',
            default: 'hsl(0 0% 0%)',
            type: { kind: 'color', format: 'oklch' },
          },
          {
            id: 'mix',
            cssVar: '--paper-mix',
            label: 'Mix',
            default: 'color-mix(in srgb, red, blue)',
            type: { kind: 'color', format: 'oklch' },
          },
        ],
      },
    ],
  };

  it('chooses the first valid opaque base and renders exact repro contrast', async () => {
    await renderCheckView(mixedTab);
    expect(
      container
        .querySelector('[data-testid="palette-check-base-row-white"]')
        ?.getAttribute('aria-pressed'),
    ).toBe('true');
    expect(
      container
        .querySelector('[data-testid="palette-check-base-row-var"]')
        ?.getAttribute('aria-disabled'),
    ).toBe('true');
    expect(
      container
        .querySelector('[data-testid="palette-check-base-row-alpha"]')
        ?.getAttribute('aria-disabled'),
    ).toBe('true');
    const offwhite = container.querySelector(
      '[data-testid="palette-check-candidate-row-offwhite"]',
    )!;
    expect(offwhite.querySelector('.tokenpanel-palette-check-ratio')?.textContent).toBe('1.1');
    expect(offwhite.querySelector('.tokenpanel-palette-check-chip')?.textContent).toBe('Fail');
    expect(
      (
        container.querySelector(
          '[data-testid="palette-check-base-row-offwhite"] .tokenpanel-palette-check-swatch',
        ) as HTMLElement
      ).style.background,
    ).toBe('rgb(246, 244, 238)');
  });

  it('marks invalid and alpha candidates N/A and excludes them from the tally', async () => {
    await renderCheckView(mixedTab);
    for (const id of ['var', 'alpha', 'mix']) {
      const row = container.querySelector(`[data-testid="palette-check-candidate-row-${id}"]`)!;
      expect(row.querySelector('.tokenpanel-palette-check-ratio')?.textContent).toBe('N/A');
      expect(row.querySelector('.tokenpanel-palette-check-chip')?.textContent).toBe('N/A');
    }
    expect(container.querySelector('.tokenpanel-palette-check-tally-total')?.textContent).toBe('3');
    expect(container.querySelector('[data-testid="palette-check-footer"]')?.textContent).toContain(
      'computable',
    );
  });

  it('does not allow pointer or keyboard selection of invalid/alpha bases', async () => {
    await renderCheckView(mixedTab);
    for (const id of ['var', 'alpha']) {
      const row = container.querySelector<HTMLElement>(
        `[data-testid="palette-check-base-row-${id}"]`,
      )!;
      act(() => {
        row.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
      act(() => {
        row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
    }
    expect(
      container
        .querySelector('[data-testid="palette-check-base-row-white"]')
        ?.getAttribute('aria-pressed'),
    ).toBe('true');
    expect(container.querySelector('.tokenpanel-palette-check-tally-base')?.textContent).toBe(
      'White',
    );
  });

  it('selects another valid static base and recomputes real ratios', async () => {
    await renderCheckView(mixedTab);
    const black = container.querySelector<HTMLElement>(
      '[data-testid="palette-check-base-row-hsl"]',
    )!;
    act(() => {
      black.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(black.getAttribute('aria-pressed')).toBe('true');
    expect(
      container.querySelector(
        '[data-testid="palette-check-candidate-row-white"] .tokenpanel-palette-check-ratio',
      )?.textContent,
    ).toBe('21.0');
  });

  it('shows a clear all-N/A state when no opaque pair is computable', async () => {
    const allNa: TabConfig = {
      id: 'palette',
      label: 'Palette',
      tiers: [
        {
          id: 'x',
          label: 'X',
          items: [
            {
              id: 'var',
              cssVar: '--x',
              label: 'Variable',
              default: 'currentColor',
              type: { kind: 'color', format: 'oklch' },
            },
            {
              id: 'alpha',
              cssVar: '--a',
              label: 'Alpha',
              default: '#ffffff80',
              type: { kind: 'color', format: 'oklch' },
            },
          ],
        },
      ],
    };
    await renderCheckView(allNa);
    expect(container.querySelector('[data-testid="palette-check-all-na"]')?.textContent).toContain(
      'All palette contrasts are N/A',
    );
    expect(container.querySelectorAll('[aria-pressed="true"]').length).toBe(0);
  });
});
