import type { TweakState } from './tweak-state';
import { structuralEqual } from '../utils/structural-equal';

export const HISTORY_LIMIT = 100;
const HISTORY_COALESCE_MS = 500;

export interface TweakHistoryEntry {
  reason: string;
  address?: string;
  identity: string;
  before: TweakState;
  after: TweakState;
  timestamp: number;
  /**
   * How to go back to `before` or forward to `after` when the two states don't
   * hold everything the entry changed. Reset and Revert all use it: they also
   * remove saved colors, which can belong to a scheme that isn't active.
   */
  replay?: Record<HistorySide, () => void>;
}

export interface HistoryRestoreResult {
  entry: TweakHistoryEntry | null;
  skippedReason?: string;
}

export interface TweakHistorySnapshot {
  entries: readonly TweakHistoryEntry[];
  cursor: number;
  canUndo: boolean;
  canRedo: boolean;
  lastSkippedReason: string | null;
}

type HistorySide = 'before' | 'after';

type Restore = (state: TweakState) => void;

function nonColorState(state: TweakState): Omit<TweakState, 'color' | 'secondary'> {
  const { color: _color, secondary: _secondary, ...rest } = state;
  return rest;
}

/** In-memory, identity-aware history for one mounted panel instance. */
export class TweakHistory {
  private items: TweakHistoryEntry[] = [];
  private cursor = 0;
  private restore: Restore = () => {};
  private getCurrentState: () => TweakState | null = () => null;
  private getIdentity: () => string = () => '';
  private listeners = new Set<() => void>();
  private lastSkippedReason: string | null = null;

  configure(options: {
    restore: Restore;
    getCurrentState: () => TweakState | null;
    getIdentity: () => string;
  }): void {
    this.restore = options.restore;
    this.getCurrentState = options.getCurrentState;
    this.getIdentity = options.getIdentity;
  }

  getSnapshot(): TweakHistorySnapshot {
    return {
      entries: this.items,
      cursor: this.cursor,
      canUndo: this.cursor > 0,
      canRedo: this.cursor < this.items.length,
      lastSkippedReason: this.lastSkippedReason,
    };
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  clear(): void {
    this.items = [];
    this.cursor = 0;
    this.lastSkippedReason = null;
    this.emit();
  }

  record(entry: TweakHistoryEntry, options: { reset?: boolean; force?: boolean } = {}): void {
    if (!options.force && structuralEqual(entry.before, entry.after)) return;
    if (options.reset) {
      this.items = [];
      this.cursor = 0;
    } else if (this.cursor < this.items.length) {
      this.items = this.items.slice(0, this.cursor);
    }

    const previous = this.items.at(-1);
    if (
      entry.address !== undefined &&
      previous?.address === entry.address &&
      previous.identity === entry.identity &&
      entry.timestamp - previous.timestamp <= HISTORY_COALESCE_MS
    ) {
      this.items = [
        ...this.items.slice(0, -1),
        { ...previous, reason: entry.reason, after: entry.after, timestamp: entry.timestamp },
      ];
    } else {
      this.items = [...this.items, entry];
      if (this.items.length > HISTORY_LIMIT) this.items = this.items.slice(-HISTORY_LIMIT);
    }
    this.cursor = this.items.length;
    this.lastSkippedReason = null;
    this.emit();
  }

  undo(): HistoryRestoreResult {
    let skippedReason: string | undefined;
    while (this.cursor > 0) {
      const result = this.step('before');
      skippedReason ??= result.skippedReason;
      if (result.entry) return { ...result, skippedReason };
    }
    this.emit();
    return { entry: null, skippedReason: skippedReason ?? this.lastSkippedReason ?? undefined };
  }

  redo(): HistoryRestoreResult {
    let skippedReason: string | undefined;
    while (this.cursor < this.items.length) {
      const result = this.step('after');
      skippedReason ??= result.skippedReason;
      if (result.entry) return { ...result, skippedReason };
    }
    this.emit();
    return { entry: null, skippedReason: skippedReason ?? this.lastSkippedReason ?? undefined };
  }

  /**
   * Restore the state after entry `index`; `-1` means the pre-history state.
   * Goes there entry by entry, because the state of the target entry alone
   * holds the colors of one scheme only.
   */
  jumpTo(index: number): HistoryRestoreResult {
    const targetCursor = Math.max(0, Math.min(index + 1, this.items.length));
    const side = targetCursor < this.cursor ? 'before' : 'after';
    let result: HistoryRestoreResult = { entry: null };
    let skippedReason: string | undefined;
    while (this.cursor !== targetCursor) {
      result = this.step(side);
      skippedReason ??= result.skippedReason;
    }
    return { ...result, skippedReason };
  }

  /** Move over one entry, back to its `before` state or forward to its `after` state. */
  private step(side: HistorySide): HistoryRestoreResult {
    const entry = this.items[side === 'before' ? this.cursor - 1 : this.cursor];
    this.cursor += side === 'before' ? -1 : 1;
    if (!entry.replay || !this.getCurrentState()) return this.restoreEntry(entry, entry[side]);
    entry.replay[side]();
    this.lastSkippedReason = null;
    this.emit();
    return { entry };
  }

  private restoreEntry(entry: TweakHistoryEntry, target: TweakState): HistoryRestoreResult {
    const current = this.getCurrentState();
    if (!current) {
      this.lastSkippedReason = 'History restore skipped because panel state is not initialized.';
      this.emit();
      return { entry: null, skippedReason: this.lastSkippedReason };
    }

    const activeIdentity = this.getIdentity();
    let restored = target;
    let skippedReason: string | undefined;
    if (entry.identity !== activeIdentity) {
      restored = { ...target, color: current.color, secondary: current.secondary };
      skippedReason = `Skipped color state for inactive identity "${entry.identity}".`;
      if (structuralEqual(nonColorState(restored), nonColorState(current))) {
        this.lastSkippedReason = skippedReason;
        this.emit();
        return { entry: null, skippedReason };
      }
    }

    this.restore(restored);
    this.lastSkippedReason = skippedReason ?? null;
    this.emit();
    return { entry, skippedReason };
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}

export function createTweakHistory(): TweakHistory {
  return new TweakHistory();
}
