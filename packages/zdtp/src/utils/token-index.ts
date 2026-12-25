/** Pure, manifest-ordered token index with collision-safe stable addresses. */

import type { PanelConfig } from '../config/panel-config';
import {
  BASE_ROLE_TIER_ID,
  resolveColorClusterFromTab,
  resolvePaletteCssVar,
  shownBaseRoles,
} from '../config/cluster-config';
import { findPaletteTier, type SemanticValue, type TierValueKind } from '../tokens/tier-model';

export interface TokenAddress {
  tabId: string;
  tierId: string;
  itemId: string;
}

type TokenSource = 'item' | 'palette-slot' | 'semantic' | 'base-role';

export interface TokenIndexEntry {
  address: TokenAddress;
  tabLabel: string;
  tierLabel: string;
  /** Empty for a base role that has no CSS variable. */
  cssVar: string;
  label: string;
  kind: TierValueKind['kind'];
  /** Unit declared for a `length` or `number` token. */
  unit?: string;
  default: string | SemanticValue;
  source: TokenSource;
}

export interface TokenIndex {
  /** The manifest items. */
  entries: readonly TokenIndexEntry[];
  /**
   * Everything that the panel counts, copies and reverts as a change: `entries`, and the base roles
   * of the primary color cluster. The panel has no editor for those of the secondary one.
   */
  tracked: readonly TokenIndexEntry[];
  entry(address: TokenAddress): TokenIndexEntry | undefined;
  addressesForCssVar(cssVar: string): readonly TokenAddress[];
}

const paletteSlotIndices = new WeakMap<TokenIndexEntry, number>();

/** Internal metadata accessor used by state evaluators without widening index entries. */
export function paletteSlotIndex(entry: TokenIndexEntry): number | undefined {
  return paletteSlotIndices.get(entry);
}

/** A stable internal key. Length prefixes avoid delimiter collisions in host ids. */
export function tokenAddressKey(address: TokenAddress): string {
  return [address.tabId, address.tierId, address.itemId]
    .map((part) => `${part.length}:${part}`)
    .join('');
}

/** The tab that shows a token. The Color tab has the sections of both color clusters. */
export function shownTabId(address: TokenAddress): string {
  return address.tabId === 'color-secondary' ? 'color' : address.tabId;
}

export function buildTokenIndex(cfg: PanelConfig): TokenIndex {
  const entries: TokenIndexEntry[] = [];
  const tracked: TokenIndexEntry[] = [];

  for (const tab of cfg.tabs) {
    // A custom tab keeps its values as single tokens, also when it carries `colorExtras`.
    const cluster = tab.id === 'color' || tab.id === 'color-secondary'
      ? resolveColorClusterFromTab(tab, cfg.tabs)
      : undefined;
    const paletteTier = findPaletteTier(tab);

    for (const tier of tab.tiers) {
      const isPalette = cluster !== undefined && tier === paletteTier;
      const isSemanticTier =
        cluster !== undefined &&
        (tier.semantic === true || (paletteTier !== undefined && tier.referencesTier === paletteTier.id));

      for (let itemIndex = 0; itemIndex < tier.items.length; itemIndex++) {
        const item = tier.items[itemIndex];
        // The cluster also takes items with a light/dark pair from other tiers.
        const isSemantic =
          isSemanticTier ||
          (cluster !== undefined && !isPalette && Object.hasOwn(cluster.semanticCssNames, item.id));
        const source: TokenSource = isPalette
          ? 'palette-slot'
          : isSemantic
            ? 'semantic'
            : 'item';
        const entry: TokenIndexEntry = {
          address: { tabId: tab.id, tierId: tier.id, itemId: item.id },
          tabLabel: tab.label,
          tierLabel: tier.label,
          cssVar: isPalette ? resolvePaletteCssVar(cluster, itemIndex) : item.cssVar,
          label: item.label,
          kind: item.type.kind,
          ...('unit' in item.type ? { unit: item.type.unit } : {}),
          default: isSemantic ? (cluster.semanticDefaults[item.id] ?? item.default) : item.default,
          source,
        };
        if (isPalette) paletteSlotIndices.set(entry, itemIndex);
        entries.push(entry);
        tracked.push(entry);
      }

      // The page gets the roles after the palette and before the semantic tokens.
      if (isPalette && tab.id === 'color') {
        for (const { role, label, cssVar } of shownBaseRoles(cluster)) {
          tracked.push({
            address: { tabId: tab.id, tierId: BASE_ROLE_TIER_ID, itemId: role },
            tabLabel: tab.label,
            tierLabel: 'Base',
            cssVar: cssVar ?? '',
            label,
            kind: 'color',
            default: cluster.baseDefaults[role] ?? 0,
            source: 'base-role',
          });
        }
      }
    }
  }

  const byAddress = new Map(tracked.map((entry) => [tokenAddressKey(entry.address), entry]));
  const byCssVar = new Map<string, TokenAddress[]>();
  for (const entry of entries) {
    const addresses = byCssVar.get(entry.cssVar) ?? [];
    addresses.push(entry.address);
    byCssVar.set(entry.cssVar, addresses);
  }

  return {
    entries,
    tracked,
    entry: (address) => byAddress.get(tokenAddressKey(address)),
    addressesForCssVar: (cssVar) => byCssVar.get(cssVar) ?? [],
  };
}
