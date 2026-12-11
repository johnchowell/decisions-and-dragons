/**
 * Undo and redo for the markdown editor: snapshots of one immutable document string.
 *
 * The design forces it. A toolbar command changes bytes the textarea never saw — the markers
 * hidden behind the painted layer, and lines outside the block the caret is in — so the browser's
 * own undo stack cannot be relied on alone: it would put back a value that never existed. Every
 * accepted state is snapshotted here instead, and the editor sets the textarea from the snapshot.
 *
 * Snapshots are whole strings because the document is one string and strings are shared, not
 * copied: two snapshots that differ by one character cost one character of new storage, not two
 * documents. What is capped is the number of entries and the total length behind them.
 *
 * Typing does not deserve one undo step per keystroke, so contiguous typing inside a time window
 * coalesces into one entry. IME composition is excluded: everything a composition produces
 * becomes a single step, because undoing into the middle of a half-composed word is nonsense.
 *
 * Free of React and the DOM: every function here takes a state and returns a new one.
 */

/** One remembered state of the document. */
export interface HistoryEntry {
  /** The whole document at that moment. */
  source: string
  /** Selection start then. */
  selStart: number
  /** Selection end then. */
  selEnd: number
}

/**
 * How a change arrived, which decides whether it may join the entry before it.
 * - `type`: ordinary editing in the textarea; coalesces when contiguous and quick.
 * - `command`: a toolbar action; always its own step, since the writer expects one press to undo.
 * - `compose`: an IME composition in progress; the whole composition becomes one step.
 */
export type HistoryChangeKind = 'type' | 'command' | 'compose'

/** Limits and feel. All optional. */
export interface HistoryOptions {
  /** Most entries kept, past + present + future. Default 200. */
  limit?: number
  /** Milliseconds within which two contiguous typing changes become one step. Default 700. */
  coalesceMs?: number
  /** Most characters held across all entries; the oldest are dropped first. Default 4,000,000. */
  maxChars?: number
}

/** The whole undo state. Treat it as immutable — every function returns a new one. */
export interface MarkdownHistory {
  /** Older states, oldest first. */
  readonly past: readonly HistoryEntry[]
  /** The state the editor is showing. */
  readonly present: HistoryEntry
  /** States undone out of, newest first, cleared by the next change. */
  readonly future: readonly HistoryEntry[]
  /** Resolved {@link HistoryOptions}. */
  readonly options: Required<HistoryOptions>
  /** When the last change was recorded, for coalescing. */
  readonly lastAt: number
  /** What the last change was. */
  readonly lastKind: HistoryChangeKind | null
  /** The span the last change left behind, so the next one can be judged contiguous. */
  readonly lastEdge: { start: number; end: number } | null
  /** True between the first `compose` change and {@link endCompose}. */
  readonly composing: boolean
}

const DEFAULTS: Required<HistoryOptions> = { limit: 200, coalesceMs: 700, maxChars: 4_000_000 }

/** Start a history at `entry`. */
export function createHistory(entry: HistoryEntry, options: HistoryOptions = {}): MarkdownHistory {
  return {
    past: [],
    present: entry,
    future: [],
    options: { ...DEFAULTS, ...options },
    lastAt: 0,
    lastKind: null,
    lastEdge: null,
    composing: false,
  }
}

/** Where two strings differ: one replaced span, found from the ends in. */
function difference(before: string, after: string): { at: number; removed: number; inserted: number } {
  let head = 0
  const max = Math.min(before.length, after.length)
  while (head < max && before[head] === after[head]) head++
  let tail = 0
  while (tail < max - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++
  return { at: head, removed: before.length - head - tail, inserted: after.length - head - tail }
}

/** Drop the oldest entries until the caps are met. The present is never dropped. */
function trim(history: MarkdownHistory): MarkdownHistory {
  const { limit, maxChars } = history.options
  let past = history.past
  const future = history.future
  const total = () => past.reduce((n, e) => n + e.source.length, history.present.source.length) +
    future.reduce((n, e) => n + e.source.length, 0)
  let chars = total()
  while (past.length > 0 && (past.length + future.length + 1 > limit || chars > maxChars)) {
    chars -= past[0].source.length
    past = past.slice(1)
  }
  return past === history.past ? history : { ...history, past }
}

/**
 * Record a new state. Returns the history unchanged when nothing about the text or the selection
 * moved, and a history whose present merely carries a new selection when only the selection moved
 * — a click is not an undo step.
 * @param history The current state.
 * @param entry The document and selection now.
 * @param meta `kind` (default `type`) and `at`, a timestamp in milliseconds (default `Date.now()`).
 */
export function record(
  history: MarkdownHistory,
  entry: HistoryEntry,
  meta: { kind?: HistoryChangeKind; at?: number } = {},
): MarkdownHistory {
  const kind = meta.kind ?? 'type'
  const at = meta.at ?? Date.now()
  const { present } = history

  if (entry.source === present.source) {
    if (entry.selStart === present.selStart && entry.selEnd === present.selEnd) return history
    return { ...history, present: entry }
  }

  const change = difference(present.source, entry.source)
  const edge = { start: change.at, end: change.at + change.inserted }
  const inserted = entry.source.slice(change.at, change.at + change.inserted)

  // A composition is one step: the state before it is banked once, then every keystroke the IME
  // produces replaces the present in place until endCompose.
  if (kind === 'compose') {
    const banked = history.composing ? history.past : [...history.past, present]
    return trim({ ...history, past: banked, present: entry, future: [], lastAt: at, lastKind: kind, lastEdge: edge, composing: true })
  }

  const contiguous = history.lastEdge !== null &&
    (change.at === history.lastEdge.end || change.at + change.removed === history.lastEdge.end)
  const joins = kind === 'type' &&
    history.lastKind === 'type' &&
    !history.composing &&
    contiguous &&
    !inserted.includes('\n') &&
    at - history.lastAt <= history.options.coalesceMs

  const next: MarkdownHistory = {
    ...history,
    past: joins ? history.past : [...history.past, present],
    present: entry,
    future: [],
    lastAt: at,
    lastKind: kind,
    lastEdge: joins && history.lastEdge ? { start: Math.min(history.lastEdge.start, edge.start), end: edge.end } : edge,
    composing: false,
  }
  return trim(next)
}

/**
 * Close an IME composition. The next change starts a new step, so a composed word and the typing
 * after it never land in the same undo.
 */
export function endCompose(history: MarkdownHistory): MarkdownHistory {
  return history.composing ? { ...history, composing: false, lastKind: 'compose' } : history
}

/** Is there anything to undo? */
export const canUndo = (history: MarkdownHistory): boolean => history.past.length > 0

/** Is there anything to redo? */
export const canRedo = (history: MarkdownHistory): boolean => history.future.length > 0

/** Step back one entry, or return the history untouched when there is none. */
export function undo(history: MarkdownHistory): MarkdownHistory {
  if (history.past.length === 0) return history
  const present = history.past[history.past.length - 1]
  return {
    ...history,
    past: history.past.slice(0, -1),
    present,
    future: [history.present, ...history.future],
    lastKind: null,
    lastEdge: null,
    composing: false,
  }
}

/** Step forward one entry, or return the history untouched when there is none. */
export function redo(history: MarkdownHistory): MarkdownHistory {
  if (history.future.length === 0) return history
  const present = history.future[0]
  return {
    ...history,
    past: [...history.past, history.present],
    present,
    future: history.future.slice(1),
    lastKind: null,
    lastEdge: null,
    composing: false,
  }
}
