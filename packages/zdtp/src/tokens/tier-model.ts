import type { BaseRoleKey, ClusterPanelSettings } from '../config/cluster-config';
import type { ColorScheme } from '../config/color-schemes';

// ---------------------------------------------------------------------------
// Value-kind discriminated union
// ---------------------------------------------------------------------------

export type TierValueKind =
  | {
      kind: 'length';
      step: number;
      unit: string;
      /**
       * Optional list of unit suffixes this row may cycle through by
       * clicking the unit label (#519). 2+ entries opts the row into an
       * interactive, click/Enter/Space-cycling unit suffix (wrapping through
       * the list); omitted or a single entry keeps today's static,
       * non-interactive unit span, pixel-identical. This kind is reused for
       * ms durations and unitless values too — only declare `units` when
       * cycling between those suffixes is valid CSS for the token.
       */
      units?: readonly string[];
    }
  | { kind: 'number'; step: number; unit?: string }
  | { kind: 'select'; options: readonly string[] }
  | { kind: 'text' }
  | { kind: 'cursor' }
  | { kind: 'content' }
  | { kind: 'mask-image' }
  /**
   * Omitting `format` (or passing `'hex'`) uses the native `<input type="color">`
   * (today's behavior, emits a hex string). Passing `'oklch'` opts into the OKLCH
   * picker that emits an `oklch(...)` string (rendering wired in later sub-tasks).
   */
  | { kind: 'color'; format?: 'hex' | 'oklch' };

// ---------------------------------------------------------------------------
// Narrowing helpers
// ---------------------------------------------------------------------------

export function isLengthKind(v: TierValueKind): v is Extract<TierValueKind, { kind: 'length' }> {
  return v.kind === 'length';
}

export function isNumberKind(v: TierValueKind): v is Extract<TierValueKind, { kind: 'number' }> {
  return v.kind === 'number';
}

export function isSelectKind(v: TierValueKind): v is Extract<TierValueKind, { kind: 'select' }> {
  return v.kind === 'select';
}

export function isTextKind(v: TierValueKind): v is Extract<TierValueKind, { kind: 'text' }> {
  return v.kind === 'text';
}

export function isCursorKind(v: TierValueKind): v is Extract<TierValueKind, { kind: 'cursor' }> {
  return v.kind === 'cursor';
}

export function isContentKind(v: TierValueKind): v is Extract<TierValueKind, { kind: 'content' }> {
  return v.kind === 'content';
}

export function isMaskImageKind(
  v: TierValueKind,
): v is Extract<TierValueKind, { kind: 'mask-image' }> {
  return v.kind === 'mask-image';
}

export function isColorKind(v: TierValueKind): v is Extract<TierValueKind, { kind: 'color' }> {
  return v.kind === 'color';
}

// ---------------------------------------------------------------------------
// Shared sub-types
// ---------------------------------------------------------------------------

export interface PillSpec {
  value: string;
  customDefault: string;
}

// ---------------------------------------------------------------------------
// Semantic value union (Ramp-native Tier-2 color editor, #459)
// ---------------------------------------------------------------------------

/**
 * A semantic token's mapping value.
 *
 * Legacy shape stays valid: a palette index (`number`) or the `'bg'` / `'fg'`
 * sentinel aliases. New variants (added for #459) let a semantic tier point at
 * an arbitrary literal color (optionally split light/dark) or reference a ramp
 * item living in another tab/tier — both resolved downstream by #467/#469.
 *
 * Defined here (not in `state/tweak-state.ts`) because `config/cluster-config.ts`
 * needs it for `ColorClusterDataConfig.semanticDefaults`, and cluster-config.ts
 * already imports types from this module — keeping the definition here avoids
 * a new type-only import cycle. `state/tweak-state.ts` re-exports it.
 */
export type SemanticValue =
  | number
  | 'bg'
  | 'fg'
  | { literal: string }
  | { literal: { light: string; dark: string } }
  | { ref: { tab?: string; tier: string; item: string } };

// ---------------------------------------------------------------------------
// Tier item
// ---------------------------------------------------------------------------

export interface TierItem {
  id: string;
  cssVar: string;
  label: string;
  default: string;
  type: TierValueKind;
  /**
   * Optional light/dark color pair for a mode-dependent row. Both sides are
   * CSS colors because downstream emission uses `light-dark()`. The ordinary
   * `default` remains the fallback value used by non-mode consumers.
   */
  modes?: { light: string; dark: string };
  pill?: PillSpec;
  readonly?: true;
}

// ---------------------------------------------------------------------------
// Tier config
// ---------------------------------------------------------------------------

export interface TierConfig {
  id: string;
  label: string;
  items: readonly TierItem[];
  /** When set, this tier's items hold references — each value is the id of
   *  an item in the tier whose id matches referencesTier. The apply pipeline
   *  emits var(--tier1-cssvar). */
  referencesTier?: string;
  /**
   * Marks this tier as a SEMANTIC tier (its items hold `SemanticValue`
   * mappings, not raw palette entries) so the panel never mistakes it for
   * the palette tier. Optional and additive — omitting it preserves today's
   * behavior (palette-tier detection stays structural, see `findPaletteTier`).
   */
  semantic?: true;
  /**
   * Cross-tab ramp-source declaration for a semantic tier owned by a tab whose
   * id is exactly `color` or `color-secondary`; `assertValidPanelConfig`
   * rejects every other owning tab id. The ramp tier(s) are the sources this
   * tier's `{ ref }` mappings may point into. Each entry names a tier id and an
   * optional tab id (omitted `tab` means "this tab"). The validator also checks
   * every declared source up front (the tab/tier must exist and share this
   * tier's kind); `resolveColorClusterFromTab`
   * (`config/cluster-config.ts`) uses the allow-list to derive each row's
   * `SemanticValue`; the grouped `TierRefSelector` picker
   * (`controls/tier-ref-selector.tsx`) renders one `<optgroup>` per declared
   * source.
   */
  referencesRamps?: readonly { tab?: string; tier: string }[];
  /** Optional visual treatment for this tier's values. Omission preserves the
   *  ordinary flat token-row rendering. */
  preview?: 'size' | 'line-height' | 'family' | 'weight' | 'bar' | 'radius' | 'duration';
  /** Font-size custom property used as the line-height specimen's base size. */
  previewBase?: string;
}

// ---------------------------------------------------------------------------
// Color cluster extras
//
// Captures everything in ColorClusterDataConfig EXCEPT palette / semantic data
// (paletteSize, paletteCssVarTemplate, semanticDefaults, semanticCssNames).
// Those fields move into the tier model as TierItems. Wave 7 wires this type
// into the color tab so ColorClusterExtras replaces the non-tier fields on
// the existing config shape.
// ---------------------------------------------------------------------------

export interface ColorClusterExtras {
  id: string;
  label?: string;
  baseRoles: Partial<Record<BaseRoleKey, string>>;
  baseDefaults: Partial<Record<BaseRoleKey, number>>;
  defaultShikiTheme: string;
  colorSchemes: Record<string, ColorScheme>;
  panelSettings: ClusterPanelSettings;
  /**
   * Config-time override map for a semantic tier's derived defaults (#499).
   * Keyed by semantic item id; when a key is present here,
   * `resolveColorClusterFromTab` uses its `SemanticValue` verbatim instead of
   * running `deriveSemanticValue` on the item's plain-string `default` — this
   * is the only way a host can ship a `{ literal: { light, dark } }` (or
   * `{ ref }`) config-time default, since `TierItem.default` itself stays a
   * plain string (Option B from #499, chosen over widening `TierItem.default`
   * to `SemanticValue` — that field is consumed generically as a plain string
   * by every tab kind, not just Color).
   */
  semanticDefaults?: Record<string, SemanticValue>;
}

// ---------------------------------------------------------------------------
// Notes tab extras (host-configurable "token notes" content, #515)
// ---------------------------------------------------------------------------

/**
 * Host-configurable "token notes" content — ONLY valid on the reserved
 * `id: 'notes'` pseudo-tab (#515). That tab renders `title` as a section
 * heading and `html` (sanitized by `utils/sanitize-html.ts`) as its body,
 * instead of a tier-driven token editor. `assertValidPanelConfig` enforces
 * the full contract: required + non-empty on `id: 'notes'`, forbidden on
 * every other tab id, and `id: 'notes'` tabs must ship `tiers: []` and no
 * `colorExtras`.
 */
export interface NotesExtras {
  title: string;
  html: string;
}

// ---------------------------------------------------------------------------
// Tab config
// ---------------------------------------------------------------------------

export interface TabConfig {
  id: string;
  label: string;
  tiers: readonly TierConfig[];
  colorExtras?: ColorClusterExtras;
  notesExtras?: NotesExtras;
}

/**
 * The palette tier of a color tab: its first tier of literal colors, whose items the other tiers
 * select by slot. The items of a tier share one kind, so the first one decides. Only colors take
 * `modes`, so a tier of `text` items with light/dark pairs is a palette too. A `semantic: true`
 * tier never is one, although its items are often color-kind (#461).
 */
export function findPaletteTier(tab: Pick<TabConfig, 'tiers'>): TierConfig | undefined {
  return tab.tiers.find((tier) => {
    const [first] = tier.items;
    // The config validator asks before anything has made sure that `type` is there.
    return (
      Boolean(first) &&
      !tier.referencesTier &&
      !tier.semantic &&
      (first.type?.kind === 'color' || first.modes !== undefined)
    );
  });
}

/** Every base role, in the order in which they are listed. */
export const BASE_ROLES: readonly BaseRoleKey[] = [
  'background',
  'foreground',
  'cursor',
  'selectionBg',
  'selectionFg',
];
