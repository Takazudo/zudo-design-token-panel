import {
  inactiveColors,
  replaceColors,
  type ColorIdentities,
  type ColorSlice,
  type RecordedIdentities,
  type TweakState,
} from './tweak-state';
import { structuralEqual } from '../utils/structural-equal';

export const HISTORY_LIMIT = 100;
const HISTORY_COALESCE_MS = 500;

export interface TweakHistoryEntry extends RecordedIdentities {
  reason: string;
  /** Edits with the same address in quick succession become one entry. */
  address?: string;
  /** Where `before` and `after` hold the token, if the entry changed only one. */
  path?: readonly string[];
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

/** A missing `secondary` equals an `undefined` one, unlike in `structuralEqual`. */
function isSameState(a: TweakState, b: TweakState): boolean {
  const parts = ({ color, secondary, ...rest }: TweakState) => [color, secondary, rest];
  return structuralEqual(parts(a), parts(b));
}

/** In-memory, identity-aware history for one mounted panel instance. */
export class TweakHistory {
  private items: TweakHistoryEntry[] = [];
  private cursor = 0;
  private restore: Restore = () => {};
  private getCurrentState: () => TweakState | null = () => null;
  private getIdentities: () => ColorIdentities = () => ({ color: '', secondary: '' });
  private listeners = new Set<() => void>();
  private lastSkippedReason: string | null = null;

  configure(options: {
    restore: Restore;
    getCurrentState: () => TweakState | null;
    getIdentities: () => ColorIdentities;
  }): void {
    this.restore = options.restore;
    this.getCurrentState = options.getCurrentState;
    this.getIdentities = options.getIdentities;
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
      previous.secondaryIdentity === entry.secondaryIdentity &&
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

  /** The last edit of one semantic color of the active scheme, if the history has one. */
  lastSemanticEdit(slice: ColorSlice, itemId: string): TweakHistoryEntry | undefined {
    const key = [slice, 'semanticMappings', itemId].join('.');
    const identities = this.getIdentities();
    return this.items
      .slice(0, this.cursor)
      .filter((entry) => entry.path?.join('.') === key && !inactiveColors(entry, identities)[slice])
      .at(-1);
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

    const inactive = inactiveColors(entry, this.getIdentities());
    const restored = replaceColors(target, current, inactive);
    const isSkipped = (slice: ColorSlice) =>
      inactive[slice] && !structuralEqual(entry.before[slice], entry.after[slice]);
    let skippedReason: string | undefined;
    if (isSkipped('color') || isSkipped('secondary')) {
      const { identity, secondaryIdentity = identity } = entry;
      const skipped = isSkipped('color') ? identity : secondaryIdentity;
      skippedReason = `Skipped color state for inactive identity "${skipped}".`;
      if (isSameState(restored, current)) {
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
