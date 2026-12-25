/** @jsxImportSource @takazudo/zfb/zudo-react */
import type { CSSProperties } from '@takazudo/zfb/zudo-react';
import type { TabConfig, TierConfig } from '../tokens/tier-model';
import { buildDashboardModel } from './model';
import type {
  DashboardChrome,
  DashboardInclude,
  DashboardMode,
  DashboardModel,
  DashboardRow,
  DashboardTier,
} from './types';

/** Visual samples are independent from the panel's editor kind. */
export type DashboardPreviewKind = NonNullable<TierConfig['preview']> | 'color' | 'shadow' | 'text';

export interface TokenDashboardProps {
  tabs: readonly TabConfig[];
  /** Selects declared per-mode defaults. 'host' follows the inherited CSS
   * color-scheme without reading browser or panel state. Defaults to 'light'. */
  mode?: DashboardMode;
  /** Selects visible rows by mode dependence. Defaults to 'all'. */
  include?: DashboardInclude;
  /** Selects the shell and mode-independent region's appearance, including
   * cards, labels, borders, diagnostics and focus/scroll affordances.
   * 'host' inherits the host's effective color-scheme. Defaults to 'light'. */
  chrome?: DashboardChrome;
  title?: string;
  /** Static multiline typography specimen. Empty strings are preserved. */
  previewText?: string;
  /** Optional root ID. Supply distinct IDs when rendering multiple instances. */
  id?: string;
  /** Per-variable sample choices, including text-editor colors and shadows. */
  previewOverrides?: Readonly<Record<string, DashboardPreviewKind>>;
}

function previewKind(
  row: DashboardRow,
  tier: DashboardTier,
  overrides: TokenDashboardProps['previewOverrides'],
): DashboardPreviewKind {
  return (
    overrides?.[row.cssVar] ??
    tier.preview ??
    (row.kind === 'color' || tier.palette ? 'color' : 'text')
  );
}

const DEFAULT_PREVIEW_TEXT =
  'Good typography gives every idea room to breathe. Compare the rhythm of several lines, the shapes of letters, and the distance between words. A token becomes useful when you can see it in context.\n\n読みやすさは、文字の大きさだけでは決まりません。行間と余白を比べて、心地よいリズムを探しましょう。0123456789';

function isTypography(kind: DashboardPreviewKind): boolean {
  return ['size', 'family', 'weight', 'line-height'].includes(kind);
}

function regionTabs(tabs: DashboardModel['tabs'], modeDependent: boolean): DashboardModel['tabs'] {
  return tabs.flatMap((tab) => {
    const tiers = tab.tiers.flatMap((tier) => {
      const rows = tier.rows.filter((row) => row.modeDependent === modeDependent);
      return rows.length > 0 ? [{ ...tier, rows }] : [];
    });
    return tiers.length > 0 ? [{ ...tab, tiers }] : [];
  });
}

/** Prove only direct local aliases and px/rem literals; never evaluate CSS. */
function rulerLength(row: DashboardRow, model: DashboardModel): string | null {
  const visited = new Set<string>();
  let current = row;
  while (current.cssValue !== null && current.resolvedValue !== null && !visited.has(current.key)) {
    visited.add(current.key);
    const value = current.resolvedValue.trim();
    if (/^(?:0|\+?(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem))$/i.test(value)) return value;
    const alias = /^var\(\s*(--[a-zA-Z0-9_-]+)\s*\)$/.exec(value);
    if (!alias) return null;
    const candidates = model.rows.filter((candidate) => candidate.cssVar === alias[1]);
    if (candidates.length !== 1) return null;
    current = candidates[0];
  }
  return null;
}

function Preview({
  row,
  tier,
  kind,
  model,
  previewText,
  colorScheme,
}: {
  row: DashboardRow;
  tier: DashboardTier;
  kind: DashboardPreviewKind;
  model: DashboardModel;
  previewText: string;
  colorScheme: 'light' | 'dark' | 'inherit';
}) {
  if (kind === 'bar') {
    const length = rulerLength(row, model);
    if (length === null)
      return (
        <div class="zdtp-dashboard__preview-unavailable">
          Ruler unavailable: requires a nonnegative px/rem length or a resolved direct alias.
        </div>
      );
    return (
      <div class="zdtp-dashboard__ruler-wrap">
        <div class="zdtp-dashboard__ruler-caption">
          Actual size · ticks every 8 CSS px · major ticks every 64 CSS px
        </div>
        <div
          class="zdtp-dashboard__scroll zdtp-dashboard__ruler-scroll"
          role="region"
          tabindex={0}
          aria-label={`${row.label} (${row.cssVar}) actual-size ruler`}
        >
          <div class="zdtp-dashboard__ruler" style={{ 'inline-size': `max(100%, ${length})` }}>
            <div class="zdtp-dashboard__ruler-origin">0</div>
            <div class="zdtp-dashboard__specimen" style={{ 'color-scheme': colorScheme }}>
              <span
                class="zdtp-dashboard__sample zdtp-dashboard__sample--bar"
                style={{ 'inline-size': length }}
                aria-hidden="true"
              />
            </div>
          </div>
        </div>
      </div>
    );
  }
  // Safe host colors intentionally have no selected resolvedValue: CSS picks
  // the side at the specimen. Context diagnostics still suppress previews.
  const previewValue =
    row.resolvedValue ??
    (model.mode === 'host' && row.modeDependent && kind === 'color' && row.diagnostics.length === 0
      ? row.cssValue
      : null);
  if (row.cssValue === null || previewValue === null || kind === 'text' || kind === 'duration')
    return null;
  const resolved = previewValue.trim().toLowerCase();
  if (!resolved) return null;
  if (kind === 'radius' || kind === 'size') {
    if (
      /^(?:auto|none|normal|(?:min|max)-content|stretch|content)$|^fit-content(?:\(|$)/.test(
        resolved,
      )
    )
      return null;
    if (/^[+-]?(?:\d*\.)?\d+(?:ms|s)$/.test(resolved)) return null;
    if (/^[+-]?(?:\d*\.)?\d+$/.test(resolved) && Number(resolved) !== 0) return null;
  }
  const value = row.cssValue;
  let style: CSSProperties;
  switch (kind) {
    case 'color':
      style = { 'background-color': value };
      break;
    case 'radius':
      style = { 'border-radius': value };
      break;
    case 'shadow':
      style = { 'box-shadow': value };
      break;
    case 'size':
      style = { 'font-size': value };
      break;
    case 'family':
      style = { 'font-family': value };
      break;
    case 'weight':
      style = { 'font-weight': value };
      break;
    case 'line-height': {
      const base = model.rows.find((candidate) => candidate.cssVar === tier.previewBase);
      style = {
        'line-height': value,
        ...(base?.cssValue !== null && base?.resolvedValue != null
          ? { 'font-size': `var(${base.cssVar})` }
          : {}),
      };
      break;
    }
  }
  const typography = isTypography(kind);
  return (
    <div
      class={`zdtp-dashboard__preview zdtp-dashboard__preview--${kind}${typography ? ' zdtp-dashboard__preview--typography zdtp-dashboard__scroll' : ''}`}
      aria-hidden={typography ? undefined : 'true'}
      role={typography ? 'region' : undefined}
      tabindex={typography ? 0 : undefined}
      aria-label={typography ? `${row.label} (${row.cssVar}) typography specimen` : undefined}
    >
      <div class="zdtp-dashboard__specimen" style={{ 'color-scheme': colorScheme }}>
        <span class={`zdtp-dashboard__sample zdtp-dashboard__sample--${kind}`} style={style}>
          {typography ? previewText : ''}
        </span>
      </div>
    </div>
  );
}

/**
 * A complete, read-only inventory of declared defaults. Works with zudo-react's
 * server renderer without hydration, browser globals, or panel configuration.
 * Include @takazudo/zdtp/dashboard/styles.css through the host's CSS pipeline.
 */
export function TokenDashboard({
  tabs,
  mode = 'light',
  include = 'all',
  chrome = 'light',
  title = 'Token dashboard',
  id,
  previewOverrides,
  previewText = DEFAULT_PREVIEW_TEXT,
}: TokenDashboardProps) {
  const model = buildDashboardModel(tabs, { mode, include });
  const visibleRows = model.tabs.flatMap((tab) => tab.tiers.flatMap((tier) => tier.rows));
  const diagnosticRows = visibleRows.filter((row) => row.diagnostics.length > 0).length;
  const regions = [
    { key: 'mode-dependent', scheme: mode, tabs: regionTabs(model.tabs, true) },
    { key: 'mode-independent', scheme: chrome, tabs: regionTabs(model.tabs, false) },
  ].filter((region) => region.tabs.length > 0);

  return (
    <div
      id={id}
      class="zdtp-dashboard"
      role="region"
      aria-label={title}
      data-mode={mode}
      data-include={include}
      data-chrome={chrome}
    >
      <div class="zdtp-dashboard__header">
        <div role="heading" aria-level={2} class="zdtp-dashboard__title">
          {title}
        </div>
        <div class="zdtp-dashboard__summary">
          <span class="zdtp-dashboard__count">{visibleRows.length} tokens</span>
          <span>
            Declared defaults · {mode} mode{include !== 'all' ? ` · ${include} only` : ''}
          </span>
          {diagnosticRows > 0 && <span>{diagnosticRows} with diagnostics</span>}
        </div>
      </div>
      {/* One local graph per instance keeps expressions intact without repeating
          every declaration per row. Chrome never reads inventory variables. */}
      <div class="zdtp-dashboard__inventory" style={{ ...model.declarations }}>
        {visibleRows.length === 0 && (
          <div
            class="zdtp-dashboard__empty"
            style={{ 'color-scheme': chrome === 'host' ? 'inherit' : chrome }}
          >
            {model.rows.length === 0 ? 'No tokens declared.' : 'No tokens match this view.'}
          </div>
        )}
        {regions.map((region) => (
          <div class="zdtp-dashboard__region" data-scheme={region.scheme}>
            {region.tabs.map((tab) => (
              <div class="zdtp-dashboard__tab" role="group" aria-label={tab.label}>
                <div class="zdtp-dashboard__tab-header">
                  <div role="heading" aria-level={3} class="zdtp-dashboard__tab-title">
                    {tab.label}
                  </div>
                  <span class="zdtp-dashboard__tab-count">
                    {tab.tiers.reduce((count, tier) => count + tier.rows.length, 0)} tokens
                  </span>
                </div>
                {tab.tiers.map((tier) => (
                  <div class="zdtp-dashboard__tier">
                    <div role="heading" aria-level={4} class="zdtp-dashboard__tier-title">
                      {tier.label}
                    </div>
                    <div
                      class={
                        tier.palette
                          ? 'zdtp-dashboard__scroll zdtp-dashboard__palette-scroll'
                          : undefined
                      }
                      role={tier.palette ? 'region' : undefined}
                      tabindex={tier.palette ? 0 : undefined}
                      aria-label={tier.palette ? `${tier.label} palette stops` : undefined}
                    >
                      <div
                        class={`zdtp-dashboard__grid${tier.palette ? ' zdtp-dashboard__palette' : ''}`}
                        role="list"
                        aria-label={tier.label}
                      >
                        {tier.rows.map((row) => {
                          const kind = previewKind(row, tier, previewOverrides);
                          const wide = !tier.palette && (kind === 'bar' || isTypography(kind));
                          return (
                            <div
                              class={`zdtp-dashboard__token${wide ? ' zdtp-dashboard__token--wide' : ''}`}
                              role="listitem"
                              data-css-var={row.cssVar}
                            >
                              <Preview
                                row={row}
                                tier={tier}
                                kind={kind}
                                model={model}
                                previewText={previewText}
                                colorScheme={region.scheme === 'host' ? 'inherit' : region.scheme}
                              />
                              <div class="zdtp-dashboard__token-content">
                                <div class="zdtp-dashboard__name">{row.label}</div>
                                <div class="zdtp-dashboard__variable">{row.cssVar}</div>
                                <div class="zdtp-dashboard__value">
                                  {row.declaredValue || '(empty)'}
                                </div>
                                {row.cssValue !== null && row.cssValue !== row.declaredValue && (
                                  <div class="zdtp-dashboard__reference">CSS: {row.cssValue}</div>
                                )}
                                {row.references.length > 0 && (
                                  <div class="zdtp-dashboard__reference">
                                    References:{' '}
                                    {row.references.map((reference) => reference.cssVar).join(', ')}
                                  </div>
                                )}
                                {row.diagnostics.map((diagnostic) => (
                                  <div
                                    class="zdtp-dashboard__diagnostic"
                                    data-diagnostic={diagnostic.code}
                                  >
                                    {diagnostic.severity === 'error'
                                      ? 'Unavailable'
                                      : 'Context needed'}
                                    : {diagnostic.message}
                                  </div>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
