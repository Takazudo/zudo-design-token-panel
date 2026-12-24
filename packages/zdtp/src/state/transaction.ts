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
  replacePersistedSlots,
  savePersistedState,
  type RemovalScope,
  type SavedColorSlots,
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
 * the established order: apply, persist, then publish component state. A
 * removal and its undo persist first, because the slots that are left decide
 * which colors the page shows.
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

  const hasColorEdits = ({ color, secondary }: TweakState) => {
    const seed = freshTweakState(cfg);
    return (
      !structuralEqual(color, seed.color) ||
      (secondary !== undefined && !structuralEqual(secondary, seed.secondary))
    );
  };

  /** False when the page shows the stylesheet's own colors, as on a load without a saved slot. */
  const showsPanelColors = (state: TweakState) => hasActiveColorSlot(cfg) || hasColorEdits(state);

  const removeOverrides: TweakStateTransaction['removeOverrides'] = (reason, scope) => {
    const before = getState();
    if (!before) return;
    const identity = activeIdentity();
    // Slots saved after the removal. Undo replaces them, so redo has to put them back.
    let savedLater: SavedColorSlots = { color: {} };

    /** `state` with the active scheme's colors: its slot if `slots` has one, otherwise `colors`. */
    const withColors = (state: TweakState, slots: SavedColorSlots, colors: TweakState) => {
      const saved = slots.color[activeIdentity()]
        ? loadPersistedState(undefined, undefined, getActivePrimaryCluster(cfg), cfg)
        : null;
      const { color, secondary = colors.secondary } = saved ?? colors;
      return { ...state, color, secondary };
    };

    const remove = () => {
      const fresh = freshTweakState(cfg);
      const slots = replacePersistedSlots(scope, identity, savedLater, fresh, undefined, cfg);
      // Revert all, redone under another scheme, leaves the colors of that scheme alone.
      const isCovered = scope === 'all-schemes' || identity === activeIdentity();
      const next = withColors(fresh, savedLater, isCovered ? fresh : (getState() ?? fresh));
      clearAppliedStyles(undefined, cfg);
      applyManifestModeDefaults(cfg);
      if (next.color !== fresh.color && showsPanelColors(next)) {
        applyColorSlices(next.color, next.secondary, cfg);
      }
      setState(next);
      return { next, slots };
    };

    const { next: after, slots: removed } = remove();

    const putBack = () => {
      const current = getState() ?? before;
      const active = activeIdentity();
      savedLater = replacePersistedSlots(scope, identity, removed, before, undefined, cfg);
      // An undone color edit leaves a slot of default values, which redo must not bring back.
      if (!hasColorEdits(current)) {
        delete savedLater.color[active];
        delete savedLater.secondary?.[active];
      }
      const next = identity === active ? before : withColors(before, removed, current);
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
      { force: Object.keys({ ...removed.color, ...removed.secondary }).length > 0 },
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
