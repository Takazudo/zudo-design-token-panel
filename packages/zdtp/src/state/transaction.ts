import type { PanelConfig } from '../config/panel-config';
import { structuralEqual } from '../utils/structural-equal';
import { createTweakHistory, type TweakHistory } from './history';
import {
  applyColorSlices,
  applyFullState,
  applyManifestModeDefaults,
  applyRestoredState,
  clearAppliedColorStyles,
  clearAppliedStyles,
  clearDroppedGenericTabOverrides,
  colorEdits,
  freshTweakState,
  getActiveColorIdentities,
  getActivePrimaryCluster,
  loadPersistedState,
  overriddenColors,
  recordIdentities,
  replacePersistedSlots,
  savePersistedState,
  type ColorSlice,
  type RemovalScope,
  type SavedColorSlots,
  type TweakState,
} from './tweak-state';

export type TweakStateUpdater = TweakState | ((previous: TweakState) => TweakState);

export interface CommitTweakStateOptions {
  address?: string;
  /** Adjusts what the edit leaves behind. The history entry is still named after the edit alone. */
  settle?: (before: TweakState, edited: TweakState) => TweakState;
  record?: boolean;
  forceRecord?: boolean;
  resetHistory?: boolean;
  timestamp?: number;
  beforeApply?: () => void;
  apply?: false | ((next: TweakState) => void);
  save?: false | ((next: TweakState) => void);
}

type StatePath = readonly string[];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/**
 * The places where two states differ. A part that only one of them has counts as one place, unless
 * it holds a single value.
 */
function changedPaths(before: unknown, after: unknown, path: StatePath = []): StatePath[] {
  if (structuralEqual(before, after)) return [];
  const a = before ?? {};
  const b = after ?? {};
  if (!isRecord(a) || !isRecord(b) || Array.isArray(a) !== Array.isArray(b)) return [path];
  const inner = [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((key) =>
    changedPaths(a[key], b[key], [...path, key]),
  );
  // The value of a semantic token can have parts, such as a light and a dark side.
  const isSemanticValue = path.length === 3 && path[1] === 'semanticMappings';
  return inner.length > 1 && (a !== before || b !== after || isSemanticValue) ? [path] : inner;
}

/** The place of the one value that differs between two states, if it is only one. */
function changedPath(before: TweakState, after: TweakState): StatePath | undefined {
  const paths = changedPaths(before, after);
  return paths.length === 1 ? paths[0] : undefined;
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

  history.configure({
    restore,
    getCurrentState: getState,
    getIdentities: () => getActiveColorIdentities(cfg),
  });

  const removeOverrides: TweakStateTransaction['removeOverrides'] = (reason, scope) => {
    const before = getState();
    if (!before) return;
    const identities = getActiveColorIdentities(cfg);
    const isSameScheme = (slice: ColorSlice) =>
      getActiveColorIdentities(cfg)[slice] === identities[slice];
    const overridden = overriddenColors(before, cfg);
    // Slots saved after the removal. Undo replaces them, so redo has to put them back.
    let savedLater: SavedColorSlots = { color: {} };

    /** The colors in `slots`, which storage has just got, of the schemes that are active now. */
    const activeColors = ({ color, secondary = {} }: SavedColorSlots) => {
      const active = getActiveColorIdentities(cfg);
      const saved = loadPersistedState(undefined, undefined, getActivePrimaryCluster(cfg), cfg);
      return {
        color: Object.hasOwn(color, active.color) ? saved?.color : undefined,
        secondary: Object.hasOwn(secondary, active.secondary) ? saved?.secondary : undefined,
      };
    };

    const remove = () => {
      const fresh = freshTweakState(cfg);
      const slots = replacePersistedSlots(scope, identities, savedLater, fresh, undefined, cfg);
      const later = activeColors(savedLater);
      // Revert all, redone under another scheme, leaves the colors of that scheme alone.
      const other = scope === 'active-scheme' ? overriddenColors(getState() ?? fresh, cfg) : {};
      const color = later.color ?? (isSameScheme('color') ? undefined : other.color);
      const secondary =
        later.secondary ?? (isSameScheme('secondary') ? undefined : other.secondary);
      const next = {
        ...fresh,
        color: color ?? fresh.color,
        secondary: secondary ?? fresh.secondary,
      };
      clearAppliedStyles(undefined, cfg);
      applyManifestModeDefaults(cfg);
      if (color || secondary) applyColorSlices(color, secondary, cfg);
      setState(next);
      return { next, slots };
    };

    const { next: after, slots: removed } = remove();
    // Storage lacks the latest edits when it is blocked or full.
    if (overridden.color) removed.color[identities.color] = overridden.color;
    if (overridden.secondary) removed.secondary[identities.secondary] = overridden.secondary;

    const putBack = () => {
      const current = getState() ?? before;
      const active = getActiveColorIdentities(cfg);
      const edits = colorEdits(current, cfg);
      savedLater = replacePersistedSlots(scope, identities, removed, before, undefined, cfg);
      // An undone color edit leaves a slot of default values, which redo must not bring back.
      if (!edits.color) delete savedLater.color[active.color];
      if (!edits.secondary) delete savedLater.secondary?.[active.secondary];
      const own = activeColors(removed);
      const next = {
        ...before,
        color: isSameScheme('color') ? before.color : (own.color ?? current.color),
        secondary: isSameScheme('secondary')
          ? before.secondary
          : (own.secondary ?? current.secondary),
      };
      clearAppliedStyles(undefined, cfg);
      applyRestoredState(next, cfg);
      setState(next);
    };

    history.record(
      {
        reason,
        ...recordIdentities(cfg),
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
    const edited =
      typeof updaterOrState === 'function' ? updaterOrState(before as TweakState) : updaterOrState;
    const next = before && opts.settle ? opts.settle(before, edited) : edited;

    opts.beforeApply?.();
    if (opts.apply === undefined) applyTransition(before, next);
    else if (opts.apply !== false) opts.apply(next);
    if (opts.save !== false)
      (opts.save ?? ((value) => savePersistedState(value, undefined, cfg)))(next);
    setState(next);

    if (before && opts.record !== false) {
      const isTokenEdit = opts.address !== undefined || reason === 'persist';
      const path = isTokenEdit ? changedPath(before, edited) : undefined;
      history.record(
        {
          reason,
          address: opts.address ?? path?.join('.'),
          path,
          ...recordIdentities(cfg),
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
