import type { PanelConfig } from '../config/panel-config';
import { structuralEqual } from '../utils/structural-equal';
import { createTweakHistory, type TweakHistory } from './history';
import {
  applyColorSlices,
  applyFullState,
  applyManifestModeDefaults,
  applyNonColorSlices,
  clearAppliedColorStyles,
  clearAppliedStyles,
  clearDroppedGenericTabOverrides,
  freshTweakState,
  getActiveColorIdentity,
  getActivePrimaryCluster,
  hasActiveColorSlot,
  loadPersistedState,
  putBackRemovedSlots,
  removePersistedOverrides,
  savePersistedState,
  type RemovalScope,
  type TweakState,
} from './tweak-state';

export type TweakStateUpdater = TweakState | ((previous: TweakState) => TweakState);

export interface CommitTweakStateOptions {
  address?: string;
  record?: boolean;
  forceRecord?: boolean;
  resetHistory?: boolean;
  timestamp?: number;
  beforeApply?: () => void;
  apply?: false | ((next: TweakState) => void);
  save?: false | ((next: TweakState) => void);
}

function changedLeafAddress(before: unknown, after: unknown, path = ''): string | undefined {
  if (structuralEqual(before, after)) return undefined;
  if (
    before === null ||
    after === null ||
    typeof before !== 'object' ||
    typeof after !== 'object' ||
    Array.isArray(before) !== Array.isArray(after)
  ) {
    return path || undefined;
  }
  const keys = new Set([
    ...Object.keys(before as Record<string, unknown>),
    ...Object.keys(after as Record<string, unknown>),
  ]);
  let found: string | undefined;
  for (const key of keys) {
    const child = changedLeafAddress(
      (before as Record<string, unknown>)[key],
      (after as Record<string, unknown>)[key],
      path ? `${path}.${key}` : key,
    );
    if (child === undefined) continue;
    if (found !== undefined) return undefined;
    found = child;
  }
  return found;
}

export interface TweakStateTransactionOptions {
  cfg: PanelConfig;
  getState: () => TweakState | null;
  /** Publish the committed state; the transaction already treats it as current. */
  setState: (next: TweakState) => void;
  history?: TweakHistory;
}

export type CommitTweakState = (
  reason: string,
  next: TweakStateUpdater,
  opts?: CommitTweakStateOptions,
) => void;

export interface TweakStateTransaction {
  commitTweakState: CommitTweakState;
  /** Go back to the defaults and take the overrides in `scope` out of storage. */
  removeOverrides: (reason: string, scope: RemovalScope) => void;
  history: TweakHistory;
}

/**
 * The sole state-mutation pipeline for a mounted panel. Side effects retain
 * the established order: apply, persist, then publish component state.
 */
export function createTweakStateTransaction({
  cfg,
  getState,
  setState,
  history = createTweakHistory(),
}: TweakStateTransactionOptions): TweakStateTransaction {
  const applyTransition = (previous: TweakState | null, next: TweakState) => {
    if (previous) clearDroppedGenericTabOverrides(previous, next, cfg);
    applyFullState(next, cfg);
  };

  const restore = (next: TweakState) => {
    const previous = getState();
    clearAppliedColorStyles(undefined, undefined, cfg);
    applyTransition(previous, next);
    savePersistedState(next, undefined, cfg);
    setState(next);
  };

  const activeIdentity = () => getActiveColorIdentity(getActivePrimaryCluster(cfg), cfg);

  history.configure({
    restore,
    getCurrentState: getState,
    getIdentity: activeIdentity,
  });

  /** False when the page shows the stylesheet's own colors, as on a load without a saved slot. */
  const showsPanelColors = ({ color, secondary }: TweakState) => {
    const seed = freshTweakState(cfg);
    return (
      hasActiveColorSlot(cfg) ||
      !structuralEqual(color, seed.color) ||
      (secondary !== undefined && !structuralEqual(secondary, seed.secondary))
    );
  };

  const removeOverrides: TweakStateTransaction['removeOverrides'] = (reason, scope) => {
    const before = getState();
    if (!before) return;
    const identity = activeIdentity();

    const remove = () => {
      // Revert all, redone under another scheme, leaves the colors of that scheme alone.
      const kept = scope === 'active-scheme' && identity !== activeIdentity() ? getState() : null;
      const fresh = freshTweakState(cfg);
      const next = kept ? { ...fresh, color: kept.color, secondary: kept.secondary } : fresh;
      clearAppliedStyles(undefined, cfg);
      applyManifestModeDefaults(cfg);
      if (kept && showsPanelColors(kept)) applyColorSlices(kept.color, kept.secondary, cfg);
      const slots = removePersistedOverrides(scope, identity, undefined, cfg);
      setState(next);
      return { next, slots };
    };

    const { next: after, slots } = remove();

    const putBack = () => {
      // Storage comes first here: it decides which colors the active scheme shows.
      putBackRemovedSlots(slots, before, undefined, cfg);
      const { color, secondary } =
        identity === activeIdentity()
          ? before
          : (loadPersistedState(undefined, undefined, getActivePrimaryCluster(cfg), cfg) ??
            getState() ??
            before);
      const next = { ...before, color, secondary };
      clearAppliedStyles(undefined, cfg);
      if (showsPanelColors(next)) {
        applyFullState(next, cfg);
        savePersistedState(next, undefined, cfg);
      } else {
        applyNonColorSlices(next, cfg);
      }
      setState(next);
    };

    history.record(
      {
        reason,
        identity,
        before,
        after,
        timestamp: Date.now(),
        replay: { before: putBack, after: remove },
      },
      // Another scheme can lose its colors while the active one is at its defaults.
      { force: Object.keys({ ...slots.color, ...slots.secondary }).length > 0 },
    );
  };

  const commitTweakState: CommitTweakState = (reason, updaterOrState, opts = {}) => {
    const before = getState();
    if (!before && typeof updaterOrState === 'function') return;
    const next =
      typeof updaterOrState === 'function' ? updaterOrState(before as TweakState) : updaterOrState;

    opts.beforeApply?.();
    if (opts.apply === undefined) applyTransition(before, next);
    else if (opts.apply !== false) opts.apply(next);
    if (opts.save !== false)
      (opts.save ?? ((value) => savePersistedState(value, undefined, cfg)))(next);
    setState(next);

    if (before && opts.record !== false) {
      history.record(
        {
          reason,
          address:
            opts.address ?? (reason === 'persist' ? changedLeafAddress(before, next) : undefined),
          identity: activeIdentity(),
          before,
          after: next,
          timestamp: opts.timestamp ?? Date.now(),
        },
        { reset: opts.resetHistory, force: opts.forceRecord },
      );
    }
  };

  return { commitTweakState, removeOverrides, history };
}
