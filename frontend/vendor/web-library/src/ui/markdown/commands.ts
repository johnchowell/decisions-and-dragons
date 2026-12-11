/**
 * Toolbar commands for the markdown editor: pure edits of one immutable document string.
 *
 * Every action has the same shape — `(source, selStart, selEnd) -> { source, selStart, selEnd }`
 * — and there is deliberately **no serializer** anywhere in this file. A command splices the
 * markers it owns into the bytes it was handed and copies everything else through untouched, so
 * text the writer did not act on is never rewritten. If a function here ever grows into
 * "render an AST back to markdown", the design has been left behind.
 *
 * The same functions drive the painted view and the raw-markdown view, which is what keeps the
 * toolbar live while someone is editing markdown by hand.
 *
 * Offsets are UTF-16 code units, exactly what `textarea.selectionStart` / `selectionEnd` give.
 * Two offsets are never legal here, and both are normalised before anything is spliced:
 *
 * - one BETWEEN the carriage return and the line feed of a CRLF pair. The caret's own conversion
 *   lands there (the painted layer hides the CR), and a splice there cuts the pair in half. See
 *   {@link outOfCrlf}.
 * - for a command that works by whole lines, a selection END that sits at the start of the next
 *   line. The writer dragged to the line below; they did not ask for it to be formatted. See
 *   `lineRange`.
 *
 * Free of React and the DOM. The block partition is imported for one reason: a command has to know
 * what it is allowed to touch. A line of dashes is a setext underline, the close of front matter,
 * a line inside a fenced block or a rule of its own, and only the partition can tell them apart —
 * so nothing here reads the shape of a line and guesses.
 */
import { protectedSpans, splitBlocks, type Block } from './blocks'

/** A document and a selection in it — a command's argument and its result. */
export interface MarkdownEdit {
  /** The whole document. */
  source: string
  /** Selection start, a UTF-16 offset into {@link MarkdownEdit.source}. */
  selStart: number
  /** Selection end; equal to {@link MarkdownEdit.selStart} for a caret. */
  selEnd: number
}

/** The shape every toolbar action shares, so a toolbar can hold them in one list. */
export type MarkdownCommand = (source: string, selStart: number, selEnd: number) => MarkdownEdit

/** `1`..`6` are ATX heading levels; `0` means "back to a paragraph". */
export type HeadingLevel = 0 | 1 | 2 | 3 | 4 | 5 | 6

/** One inline link found in the source: `[text](url "title")`. */
export interface MarkdownLink {
  /** Offset of the `[`. */
  start: number
  /** Offset just past the `)`. */
  end: number
  /** The link text, as written (escapes not resolved). */
  text: string
  /** The destination, with any wrapping `<>` removed. */
  url: string
  /** The optional title, quotes removed; absent when the link has none. */
  title?: string
  /**
   * The title exactly as it stands in the document, its quotes and any escapes included — `'the
   * "big" book'` rather than `the "big" book`.
   *
   * {@link applyLink} writes THIS back, never {@link MarkdownLink.title}. A title the writer did
   * not ask to change has to reach the document as they typed it, and re-quoting the stripped
   * title with double quotes turned a perfectly good link into something that is not a link at
   * all the moment the title carried a double quote of its own.
   */
  titleSource?: string
}

/* ------------------------------------------------------------------ primitives */

const clamp = (n: number, lo: number, hi: number) => (n < lo ? lo : n > hi ? hi : n)

/**
 * An offset that is never inside a CRLF pair.
 *
 * The painted layer hides the carriage return of a `\r\n`, because a `<textarea>` normalises its
 * own value to LF and the two layers have to hold the same bytes. So two source offsets share one
 * painted offset, and the caret's conversion gives the later of them — the offset between the CR
 * and the LF. Splicing there breaks the pair and leaves a lone carriage return, which is the one
 * line ending this editor does not read back. To a writer the pair is a single character, so the
 * offset in front of it is the one they meant.
 *
 * @param source The document.
 * @param offset Any offset into it.
 * @returns The same offset, or the one in front of the pair it was inside.
 */
export function outOfCrlf(source: string, offset: number): number {
  return offset > 0 && source[offset] === '\n' && source[offset - 1] === '\r' ? offset - 1 : offset
}

/** The selection, low offset first, clamped inside the document and never inside a CRLF pair. */
function order(source: string, a: number, b: number): [number, number] {
  const lo = outOfCrlf(source, clamp(Math.min(a, b), 0, source.length))
  const hi = outOfCrlf(source, clamp(Math.max(a, b), 0, source.length))
  return [lo, hi]
}

/**
 * The range a command that works by whole lines really acts on.
 *
 * A selection that stops at the very start of a line was made by dragging down or by shift-Down,
 * and the line it stops on holds none of it. Formatting that line as well is the behaviour every
 * word processor is careful not to have, so an end that sits on a line start belongs to the line
 * before it. A caret is left alone.
 */
function lineRange(source: string, a: number, b: number): [number, number] {
  const [start, end] = order(source, a, b)
  if (end === start || end === 0 || lineStartAt(source, end) !== end) return [start, end]
  const back = source.slice(end - 2, end) === '\r\n' ? end - 2 : end - 1
  return [start, back < start ? start : back]
}

/** Is the character at `index` escaped, i.e. preceded by an odd run of backslashes? */
function isEscaped(source: string, index: number): boolean {
  let n = 0
  for (let i = index - 1; i >= 0 && source[i] === '\\'; i--) n++
  return n % 2 === 1
}

/** The maximal run of `ch` that contains `index`. A run never crosses a line break. */
function runAt(source: string, index: number, ch: string): { start: number; end: number } {
  let start = index
  while (start > 0 && source[start - 1] === ch) start--
  let end = index
  while (end < source.length && source[end] === ch) end++
  return { start, end }
}

/** Offset of the first character of the line containing `index`. */
function lineStartAt(source: string, index: number): number {
  return source.lastIndexOf('\n', index - 1) + 1
}

/**
 * Offset of the end of the text of the line containing `index` — before its line break, or the end
 * of the document.
 *
 * It stops in FRONT of the carriage return of a CRLF pair, not between the two. Everything that
 * writes at the end of a line (a rule, a fence, the cut of a setext underline) splices here, and
 * splicing inside the pair would leave a lone carriage return.
 */
function lineEndAt(source: string, index: number): number {
  const i = source.indexOf('\n', index)
  if (i < 0) return source.length
  return i > 0 && source[i - 1] === '\r' ? i - 1 : i
}

/** Where the next line starts, given the end of this line's text. The end of the document if none. */
function nextLineStart(source: string, textEnd: number): number {
  if (source.startsWith('\r\n', textEnd)) return textEnd + 2
  return source[textEnd] === '\n' ? textEnd + 1 : textEnd
}

/** Does this text open with a line break of either spelling? */
const startsWithBreak = (text: string) => /^\r?\n/.test(text)

/**
 * The line break to write at `textEnd`.
 *
 * A command takes the ending the document already uses rather than always writing LF, so adding a
 * rule to a CRLF document does not leave it with two kinds of line ending.
 */
function breakAt(source: string, textEnd: number): string {
  if (source.startsWith('\r\n', textEnd)) return '\r\n'
  if (source[textEnd] === '\n') return '\n'
  // The last line has no break of its own to copy, so follow the rest of the document.
  return source.includes('\r\n') ? '\r\n' : '\n'
}

/** Remove `[from, to)` and carry the selection across the hole. */
function cut(source: string, from: number, to: number, sel: [number, number]): { source: string; sel: [number, number] } {
  const map = (p: number) => (p <= from ? p : p >= to ? p - (to - from) : from)
  return { source: source.slice(0, from) + source.slice(to), sel: [map(sel[0]), map(sel[1])] }
}

/* ------------------------------------------------------------------ inline marks */

/**
 * The run of marker characters at `index`, when that run can carry `marker`.
 *
 * A run is read conservatively: it must be exactly as long as the marker, so `**` is never read
 * as two italics, with one exception — a run of three asterisks or underscores, which markdown
 * defines as bold and italic together, so `***word***` can lose either mark on its own. Anything
 * longer is left alone rather than guessed at.
 */
function carrierRun(source: string, index: number, marker: string): { start: number; end: number } | null {
  const ch = marker[0]
  if (source[index] !== ch) return null
  const run = runAt(source, index, ch)
  const len = run.end - run.start
  const nestable = (ch === '*' || ch === '_') && len === 3 && marker.length < 3
  if (len !== marker.length && !nestable) return null
  return isEscaped(source, run.start) ? null : run
}

/** The same run, seen from an offset the marker must start at. */
function emphasisRun(source: string, index: number, marker: string): { start: number; end: number } | null {
  if (index < 0 || !source.startsWith(marker, index)) return null
  return carrierRun(source, index, marker)
}

/** An opening marker sits at the inner end of its run: the `**` of `***word***` is at index 1. */
function openerAt(source: string, index: number, marker: string): boolean {
  const run = emphasisRun(source, index, marker)
  return run !== null && run.end === index + marker.length
}

/** A closing marker sits at the inner start of its run. */
function closerAt(source: string, index: number, marker: string): boolean {
  const run = emphasisRun(source, index, marker)
  return run !== null && run.start === index
}

/**
 * Every run on one line that could carry `marker`, with the offset the marker would take in each
 * role. Runs are then paired 1st-2nd, 3rd-4th, and so on: pairing beats a nearest-marker search,
 * which would read the gap between two bold words as bold itself.
 */
function markerRuns(source: string, from: number, to: number, marker: string): { open: number; close: number }[] {
  const ch = marker[0]
  const m = marker.length
  const nestable = ch === '*' || ch === '_'
  const runs: { open: number; close: number }[] = []
  for (let i = from; i < to; i++) {
    if (source[i] !== ch) continue
    let end = i
    while (end < to && source[end] === ch) end++
    const len = end - i
    if ((len === m || (nestable && len === 3 && m < 3)) && !isEscaped(source, i)) runs.push({ open: end - m, close: i })
    i = end - 1
  }
  return runs
}

/** The marked spans on one line, as innermost marker offsets. */
function spansOnLine(source: string, lineStart: number, lineEnd: number, marker: string): { open: number; close: number }[] {
  const runs = markerRuns(source, lineStart, lineEnd, marker)
  const spans: { open: number; close: number }[] = []
  for (let i = 0; i + 1 < runs.length; i += 2) spans.push({ open: runs[i].open, close: runs[i + 1].close })
  return spans
}

/**
 * Add or remove one inline mark. `markers[0]` is the one written when the mark is applied; the
 * rest are only recognised when removing, so `__bold__` un-bolds even though the button writes
 * `**bold**`. Three ways of already being marked are understood, and all three come back with a
 * sane selection: the markers sit just outside the selection, the selection contains them, or
 * the selection sits inside a marked span on the same line.
 */
function toggleInline(
  source: string,
  selStart: number,
  selEnd: number,
  markers: readonly string[],
): MarkdownEdit {
  const [start, end] = order(source, selStart, selEnd)

  // An inline mark asks what it is standing IN, the way every line command already does. Inside a
  // fence, indented code, a table or front matter, `**` is not a marker — it is two stars in
  // somebody's code — and the editor shows those blocks as raw source, so the writer meets exactly
  // the characters the button wrote. The caret rule below is what made it reachable with no
  // selection at all: a caret resting in a code sample plus one press of Bold rewrote the sample.
  //
  // INLINE CODE IS NO LONGER THE EXCEPTION, and the reason it was one has been answered where that
  // reason really lived. It ran unguarded so a control the header LIT inside a code block could
  // still be pressed off — the dead button this editor may not have. The header does not light it
  // there any more: `markdownToolDisabled` takes every markdown-writing control off inside a code
  // block and `pressedOf` draws none of them lit, so all the exception still bought was a backtick
  // pair spliced into the writer's program. It bought that one level down as well, where the
  // header is not even told: a fence under a bullet or inside a quote is a `list` or a `quote` to
  // the block kind `marksAt` reads, so Inline code arrives live there and wrote `` `echo` `` into
  // a shell sample. What this writes is guarded at every depth now. What the header still LIGHTS
  // one level down is `marksAt`'s to answer, and that is not this file.
  if (protectedSpans(source).some(s => overlaps(s, start, end))) {
    return { source, selStart: start, selEnd: end }
  }

  for (const marker of markers) {
    const m = marker.length

    // 1. `**|bold|**` — the markers hug the selection.
    if (start >= m && openerAt(source, start - m, marker) && closerAt(source, end, marker)) {
      return {
        source: source.slice(0, start - m) + source.slice(start, end) + source.slice(end + m),
        selStart: start - m,
        selEnd: end - m,
      }
    }

    // 2. `|**bold**|` — the selection carries the markers (all of them, when they are nested).
    // The runs at both ends must be ones that could carry this marker, so selecting all of
    // `**hi**` and pressing italic adds a star rather than stealing one from the bold.
    if (end - start >= 2 * m) {
      const open = carrierRun(source, start, marker)
      const close = end >= 1 ? carrierRun(source, end - 1, marker) : null
      if (open && close && open.start === start && close.end === end && open.end <= close.start) {
        const out = source.slice(0, open.end - m) + source.slice(open.end, close.start) + source.slice(close.start + m)
        return { source: out, selStart: start, selEnd: end - 2 * m }
      }
    }

    // 3. `**bo|ld**` — the caret or selection is inside a marked span.
    const span = spansOnLine(source, lineStartAt(source, start), lineEndAt(source, end), marker)
      .find(s => s.open + m <= start && end <= s.close)
    if (span) {
      const out = source.slice(0, span.open) + source.slice(span.open + m, span.close) + source.slice(span.close + m)
      return { source: out, selStart: start - m, selEnd: end - m }
    }
  }

  // Not marked yet: wrap.
  const marker = markers[0]
  let inner = start
  let innerEnd = end
  if (start === end) {
    // A CARET. This is the word-processor habit of arming a mark before typing, and there is
    // nothing here to arm: a command is one edit of one string, with no state that outlives it.
    // The empty pair this used to open was four characters of syntax the writer could SEE, in the
    // painted layer and in the markdown — and `****` is not even inert once it is saved: the read
    // view renders it as a horizontal rule. So the mark goes on the word the caret is touching,
    // which is the only text on that line the press can have meant.
    const word = wordAt(source, start)
    if (word === null) return { source, selStart: start, selEnd: end }
    inner = word[0]
    innerEnd = word[1]
  } else {
    // Trailing spaces belong outside the markers, the way a word processor treats a selection that
    // ran one space long.
    while (inner < innerEnd && /\s/.test(source[inner])) inner++
    while (innerEnd > inner && /\s/.test(source[innerEnd - 1])) innerEnd--
    // A selection of nothing but blanks names no text to mark either, and a pair written around
    // nothing is the same visible syntax by another route.
    if (inner === innerEnd) return { source, selStart: start, selEnd: end }
  }
  const out = source.slice(0, inner) + marker + source.slice(inner, innerEnd) + marker + source.slice(innerEnd)
  return { source: out, selStart: inner + marker.length, selEnd: innerEnd + marker.length }
}

/**
 * What counts as one word to {@link wordAt}.
 *
 * Letters, digits, the underscore and the two apostrophes that sit INSIDE a word, so `don't` is
 * one word. The hyphen is deliberately not here: it is also a list marker, and a caret just after
 * the `-` of `- item` would otherwise hand a press of Bold the marker itself to wrap.
 */
const WORD_CHAR = /[\p{L}\p{N}_'’]/u

/**
 * The word the caret is touching, as `[start, end)`, or `null` when it is touching none.
 *
 * Touching means a word character on either side of it: a caret just after a word the writer has
 * finished typing marks that word, and a caret in front of one marks the word ahead. A caret in
 * open space names nothing at all, and the command then does nothing rather than leaving markers
 * behind that the writer has to find and delete. A run never crosses a line break, because no
 * line break is a word character.
 */
function wordAt(source: string, at: number): [number, number] | null {
  const ahead = at < source.length && WORD_CHAR.test(source[at])
  const behind = at > 0 && WORD_CHAR.test(source[at - 1])
  if (!ahead && !behind) return null
  let from = at
  while (from > 0 && WORD_CHAR.test(source[from - 1])) from--
  let to = at
  while (to < source.length && WORD_CHAR.test(source[to])) to++
  // A lone apostrophe is punctuation, not a word to mark.
  return /[\p{L}\p{N}]/u.test(source.slice(from, to)) ? [from, to] : null
}

/** Bold the selection, or un-bold it when it is already bold (`**` written, `__` also removed). */
export const toggleBold: MarkdownCommand = (source, selStart, selEnd) =>
  toggleInline(source, selStart, selEnd, ['**', '__'])

/** Italicise the selection, or remove it when already italic (`*` written, `_` also removed). */
export const toggleItalic: MarkdownCommand = (source, selStart, selEnd) =>
  toggleInline(source, selStart, selEnd, ['*', '_'])

/** Strike the selection through, or remove the strike (`~~`). */
export const toggleStrikethrough: MarkdownCommand = (source, selStart, selEnd) =>
  toggleInline(source, selStart, selEnd, ['~~'])

/**
 * Mark the selection as inline code, or unmark it (a single backtick pair).
 *
 * Guarded like every other mark: inside a code block a backtick is a character of the writer's
 * program and not a marker. See {@link toggleInline}.
 */
export const toggleInlineCode: MarkdownCommand = (source, selStart, selEnd) =>
  toggleInline(source, selStart, selEnd, ['`'])

/* ------------------------------------------------------------------ links */

/** `[text](dest "title")`, with balanced parentheses allowed one level deep in the destination. */
const INLINE_LINK = /\[((?:\\.|[^[\]\\])*)\]\([ \t]*(<[^<>\n]*>|(?:\\.|[^\s()\\]|\([^\s()]*\))*)(?:[ \t]+("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'))?[ \t]*\)/g

const stripAngles = (dest: string) => (dest.startsWith('<') && dest.endsWith('>') ? dest.slice(1, -1) : dest)

/** A destination needs `<>` when it carries a space or a bracket that would end it early. */
const writeDest = (url: string) => (/[\s()<>]/.test(url) ? `<${url.replace(/[<>]/g, '')}>` : url)

const LOOKS_LIKE_URL = /^(?:[a-z][a-z0-9+.-]*:\/\/|mailto:|www\.)\S*$/i

/**
 * The inline link the selection sits in, or `null`. Use it to fill a link dialog before calling
 * {@link applyLink}, and to decide whether the button should read "Link" or "Edit link".
 * @param source The document.
 * @param selStart Selection start.
 * @param selEnd Selection end.
 */
export function linkAt(source: string, selStart: number, selEnd: number): MarkdownLink | null {
  const [start, end] = order(source, selStart, selEnd)
  const from = lineStartAt(source, start)
  const line = source.slice(from, lineEndAt(source, end))
  INLINE_LINK.lastIndex = 0
  for (let m = INLINE_LINK.exec(line); m; m = INLINE_LINK.exec(line)) {
    const at = from + m.index
    const to = at + m[0].length
    if (at <= start && end <= to && !isEscaped(source, at)) {
      const title = m[3] ? m[3].slice(1, -1) : undefined
      return {
        start: at, end: to, text: m[1], url: stripAngles(m[2] ?? ''),
        ...(title === undefined ? {} : { title, titleSource: m[3] }),
      }
    }
  }
  return null
}

/**
 * Insert a link, or edit the one the selection is already in. Nothing outside the link's own
 * bytes is touched, so editing a URL leaves the surrounding sentence alone.
 *
 * With no link under the selection: the selected text becomes the link text (a selection that is
 * itself a URL becomes both text and destination), and when no destination is known the caret is
 * left inside the empty `()` ready for it.
 * @param source The document.
 * @param selStart Selection start.
 * @param selEnd Selection end.
 * @param link `url` is the destination (omitted or `''` leaves it empty); `text` overrides the link text.
 */
export function applyLink(
  source: string,
  selStart: number,
  selEnd: number,
  link: { url?: string; text?: string } = {},
): MarkdownEdit {
  const [start, end] = order(source, selStart, selEnd)
  const found = linkAt(source, start, end)
  if (found) {
    const text = link.text ?? found.text
    const url = link.url ?? found.url
    // The title as the writer wrote it, quotes and all — see {@link MarkdownLink.titleSource}.
    const title = found.titleSource === undefined ? '' : ` ${found.titleSource}`
    const written = `[${text}](${url === '' ? '' : writeDest(url)}${title})`
    return {
      source: source.slice(0, found.start) + written + source.slice(found.end),
      selStart: found.start + 1,
      selEnd: found.start + 1 + text.length,
    }
  }

  // Trim the selection the same way the inline marks do, so a stray trailing space stays outside.
  let inner = start
  let innerEnd = end
  while (inner < innerEnd && /\s/.test(source[inner])) inner++
  while (innerEnd > inner && /\s/.test(source[innerEnd - 1])) innerEnd--
  const selected = source.slice(inner, innerEnd)
  const url = link.url ?? (selected !== '' && LOOKS_LIKE_URL.test(selected) ? selected : '')
  const text = link.text ?? (selected !== '' ? selected : url)
  const written = `[${text}](${url === '' ? '' : writeDest(url)})`
  const at = selected === '' ? start : inner
  const upto = selected === '' ? end : innerEnd
  const out = source.slice(0, at) + written + source.slice(upto)
  // With a destination, hold the text so it can be typed over; without one, sit where the URL goes.
  const caret = at + written.length - 1
  return url === ''
    ? { source: out, selStart: caret, selEnd: caret }
    : { source: out, selStart: at + 1, selEnd: at + 1 + text.length }
}

/** Unwrap the link the selection is in, leaving its text; a no-op when there is no link. */
export const removeLink: MarkdownCommand = (source, selStart, selEnd) => {
  const [start, end] = order(source, selStart, selEnd)
  const found = linkAt(source, start, end)
  if (!found) return { source, selStart: start, selEnd: end }
  return {
    source: source.slice(0, found.start) + found.text + source.slice(found.end),
    selStart: found.start,
    selEnd: found.start + found.text.length,
  }
}

/**
 * Write an image at the selection: `![alt](url)`.
 *
 * The selected text becomes the alt text, and the alt text is exactly what the painted view then
 * shows as the picture's chip — so a writer who selects "the tavern map" and presses the picture
 * button gets a named picture, never a row of syntax to repair. A selection that is itself a URL
 * becomes the destination instead, because nobody wants a picture called `https://…`.
 *
 * With no destination the caret is left between the parentheses, ready for one; with a destination
 * the alt text is left selected so it can be typed over. This is an insertion and not a rewrite:
 * every byte outside the new `![…](…)` is copied through.
 *
 * @param source The document.
 * @param selStart Selection start.
 * @param selEnd Selection end.
 * @param image `url` is the destination (omitted or `''` leaves it empty); `alt` overrides the name.
 */
export function insertImage(
  source: string,
  selStart: number,
  selEnd: number,
  image: { url?: string; alt?: string } = {},
): MarkdownEdit {
  const [start, end] = order(source, selStart, selEnd)
  // Trim the same way the inline marks and links do, so a stray trailing space stays outside.
  let inner = start
  let innerEnd = end
  while (inner < innerEnd && /\s/.test(source[inner])) inner++
  while (innerEnd > inner && /\s/.test(source[innerEnd - 1])) innerEnd--
  const selected = source.slice(inner, innerEnd)
  const isUrl = selected !== '' && LOOKS_LIKE_URL.test(selected)
  const url = image.url ?? (isUrl ? selected : '')
  const alt = image.alt ?? (isUrl ? '' : selected)
  const written = `![${alt}](${url === '' ? '' : writeDest(url)})`
  const at = selected === '' ? start : inner
  const upto = selected === '' ? end : innerEnd
  const out = source.slice(0, at) + written + source.slice(upto)
  // With a destination, hold the name so it can be typed over; without one, sit where the URL goes.
  const caret = at + written.length - 1
  return url === ''
    ? { source: out, selStart: caret, selEnd: caret }
    : { source: out, selStart: at + 2, selEnd: at + 2 + alt.length }
}

/* ------------------------------------------------------------------ block rewriting */

/**
 * Return the replacement for a line, or `null` to drop the line entirely.
 *
 * `start` is the line's own offset in the document being rewritten, so a rewrite can ask the block
 * partition what the line IS before it changes it — the shape of a line is not enough to tell a
 * heading from a line of somebody's code sample.
 */
type LineRewrite = (text: string, index: number, lines: readonly string[], start: number) => string | null

/**
 * Rewrite every line the selection touches and carry the selection with them. Positions in the
 * untouched part of a line move by that line's prefix delta; a position inside a prefix that was
 * replaced lands at the end of the new prefix; a position on a dropped line lands where the line
 * began. Only the touched lines are rebuilt — the rest of the document is copied through.
 */
function rewriteLines(source: string, selStart: number, selEnd: number, rewrite: LineRewrite): MarkdownEdit {
  const [start, end] = order(source, selStart, selEnd)
  const first = lineStartAt(source, start)
  const last = lineEndAt(source, end)
  const block = source.slice(first, last)
  const texts = block.split('\n')

  const starts: number[] = []
  let at = first
  for (const t of texts) {
    starts.push(at)
    at += t.length + 1
  }

  const out = texts.map((t, i) => rewrite(t, i, texts, starts[i]))
  const kept: string[] = []
  for (const t of out) if (t !== null) kept.push(t)
  const newBlock = kept.join('\n')
  const newSource = source.slice(0, first) + newBlock + source.slice(last)

  const map = (pos: number): number => {
    // `pos === first` is the start of a rewritten line, not outside it: a selection that begins
    // there must move with the text it was in front of, past the prefix the command just added.
    if (pos < first) return pos
    if (pos >= last) return pos + (newBlock.length - block.length)
    let i = texts.length - 1
    while (i > 0 && pos < starts[i]) i--
    let lineStart = first
    for (let k = 0; k < i; k++) {
      const o = out[k]
      if (o !== null) lineStart += o.length + 1
    }
    lineStart = clamp(lineStart, first, first + newBlock.length)
    const replacement = out[i]
    if (replacement === null) return lineStart
    const old = texts[i]
    let same = 0
    while (
      same < old.length && same < replacement.length &&
      old[old.length - 1 - same] === replacement[replacement.length - 1 - same]
    ) same++
    const col = pos - starts[i]
    const oldChange = old.length - same
    const newChange = replacement.length - same
    const newCol = col >= oldChange ? col + (replacement.length - old.length) : Math.min(col, newChange)
    return clamp(lineStart + newCol, first, first + newBlock.length)
  }

  return { source: newSource, selStart: map(start), selEnd: map(end) }
}

/* ------------------------------------------------------------------ block prefixes */

const TASK_RE = /^([ \t]*)([-*+])([ \t]+)\[([ xX])\](?:[ \t]+|$)/
/**
 * A task box after ANY list marker, numbered ones included, and inside a quote.
 *
 * `TASK_RE` reads the shape of a BULLET item, because that is what `listPrefix` has to report to
 * the list buttons. The painter is not so strict: it draws a checkbox on every item that carries a
 * box, so `1. [ ] pack the cart` gets one as well, and so does `> - [ ] pack the cart` now that a
 * quote paints what it holds. The tick command has to match exactly what the painter draws, or that
 * checkbox is a button that does nothing when it is pressed.
 * `tools/md-projection.mjs` holds the two together over the whole fixture corpus.
 *
 * The quote levels join the indent in group 1, so the offset arithmetic below — indent, then
 * marker, then one character to the box — is unchanged.
 */
const TASK_BOX_RE = /^([ \t]*(?:>[ \t]?)*[ \t]*)((?:[-*+]|\d{1,9}[.)])[ \t]+)\[([ xX])\](?:[ \t]+|$)/
/** The prefix Enter repeats: indent, quote levels, a list marker, then a task box. All optional. */
const CONTINUE_RE = /^([ \t]*)((?:>[ \t]?)*)((?:[-*+]|\d{1,9}[.)])[ \t]+)?(\[[ xX]\][ \t]+)?/
const BULLET_RE = /^([ \t]*)([-*+])(?:[ \t]+|$)/
const ORDERED_RE = /^([ \t]*)(\d{1,9})([.)])(?:[ \t]+|$)/
const QUOTE_RE = /^([ \t]*)(>)([ \t]?)/
const QUOTE_LEAD_RE = /^[ \t]*(?:>[ \t]?)*/
const ATX_RE = /^( {0,3})(#{1,6})(?:[ \t]+|$)/
const SETEXT_RE = /^ {0,3}(=+|-+)[ \t]*$/
const FENCE_RE = /^( {0,3})(`{3,}|~{3,})(.*)$/
const HR_RE = /^ {0,3}((?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/

/** What a line already starts with, so a command can replace one list form with another. */
interface ListPrefix {
  kind: 'bullet' | 'ordered' | 'task' | 'none'
  /** Leading whitespace, kept by every conversion. */
  indent: string
  /** The `-`, `*` or `+` of a bullet or task item; empty otherwise. */
  bullet: string
  /** `true`/`false` for a task item, `undefined` otherwise. */
  checked?: boolean
  /** Characters before the item's own text. */
  length: number
}

/** Read the list marker a line begins with. Task items are reported as `task`, not `bullet`. */
function listPrefix(text: string): ListPrefix {
  const task = TASK_RE.exec(text)
  if (task) return { kind: 'task', indent: task[1], bullet: task[2], checked: task[4] !== ' ', length: task[0].length }
  const bullet = BULLET_RE.exec(text)
  if (bullet && !HR_RE.test(text)) return { kind: 'bullet', indent: bullet[1], bullet: bullet[2], length: bullet[0].length }
  const ordered = ORDERED_RE.exec(text)
  if (ordered) return { kind: 'ordered', indent: ordered[1], bullet: '', length: ordered[0].length }
  // `length` is what stands in front of the line's own TEXT, and on a line with no marker that is
  // its indent. Reporting 0 here made `setListMarker` write the indent and then copy the whole
  // line after it, indent and all: `  note` came back as `  -   note`, with the writer's own two
  // spaces duplicated.
  const indent = /^[ \t]*/.exec(text)![0]
  return { kind: 'none', indent, bullet: '', length: indent.length }
}

const isBlank = (text: string) => text.trim() === ''

/** The `> ` levels a line opens with; headings and lists are written after them, never before. */
const quoteLead = (text: string) => QUOTE_LEAD_RE.exec(text)![0]

/** A line that a setext underline could belong to: ordinary paragraph text, nothing else. */
function isParagraphish(text: string): boolean {
  if (isBlank(text) || SETEXT_RE.test(text) || HR_RE.test(text)) return false
  return !ATX_RE.test(text) && !QUOTE_RE.test(text) && !FENCE_RE.test(text) && listPrefix(text).kind === 'none'
}

/**
 * Drop the `====` / `----` underline of every setext heading the selection really touches, so a
 * heading command can rewrite the line above it without leaving an orphan rule behind.
 *
 * What counts as an underline is decided by the block partition, never by the shape of a line.
 * The same three characters close YAML front matter, sit inside a fenced code block, and stand on
 * their own as a thematic break after a list; a scan that read the line above and the line below
 * deleted all three. Only the underline of a `setext` block is ever cut, and its line break goes
 * with it, so the block above does not gain a blank line.
 *
 * What bounds the cut is the SELECTION, not the block. A setext heading's content is every line of
 * the hard-wrapped paragraph above the underline, so a block-wide guard says yes to a caret sitting
 * three lines up and deletes a `---` that writer never selected. The underline is only orphaned
 * when the line it underlines is the one being rewritten, so it goes with that line and with no
 * other.
 */
function dropSetext(source: string, start: number, end: number): { source: string; sel: [number, number] } {
  const first = lineStartAt(source, start)
  const last = lineEndAt(source, end)
  const cuts: [number, number][] = []
  for (const block of splitBlocks(source)) {
    if (block.kind !== 'setext') continue
    if (block.start > last || block.end <= first) continue
    const tail = block.text.endsWith('\r\n') ? 2 : block.text.endsWith('\n') ? 1 : 0
    const underlineEnd = block.end - tail
    const underlineStart = lineStartAt(source, underlineEnd)
    // A setext block always has a line above its underline; keep the guard so a partition that
    // ever disagreed cannot make this delete the block's only line.
    if (underlineStart <= block.start) continue
    const before = source.slice(underlineStart - 2, underlineStart) === '\r\n' ? underlineStart - 2 : underlineStart - 1
    // `before` is the line break that ends the last content line, so `lineStartAt(before)` is where
    // that line begins. The selection has to reach that line — the one about to be rewritten — or
    // the underline itself. Anything further up the same block is a line the command leaves alone,
    // and its underline is still doing its job.
    if (lineStartAt(source, before) > last || underlineEnd < first) continue
    cuts.push([before, underlineEnd])
  }
  let out = source
  let sel: [number, number] = [start, end]
  for (let i = cuts.length - 1; i >= 0; i--) {
    const done = cut(out, cuts[i][0], cuts[i][1], sel)
    out = done.source
    sel = done.sel
  }
  return { source: out, sel }
}

/** The heading level of a line: its ATX hashes, or the setext underline on the line after it. */
function levelOf(text: string, next: string | undefined): number {
  const body = text.slice(quoteLead(text).length)
  const atx = ATX_RE.exec(body)
  if (atx) return atx[2].length
  if (next !== undefined && SETEXT_RE.test(next) && isParagraphish(text)) return next.trimStart().startsWith('=') ? 1 : 2
  return 0
}

/**
 * Make every line the selection touches a heading of `level`, or a paragraph again when they are
 * all already at that level (so the same button toggles). `level` 0 always means paragraph.
 *
 * A setext underline under a converted line is removed with it, a `>` quote keeps its place ahead
 * of the hashes, and a list marker gives way to them — nothing else moves.
 * @param source The document.
 * @param selStart Selection start.
 * @param selEnd Selection end.
 * @param level 1..6 for `#`..`######`, 0 for a paragraph.
 */
export function heading(source: string, selStart: number, selEnd: number, level: HeadingLevel): MarkdownEdit {
  const [start, end] = lineRange(source, selStart, selEnd)
  const scope = lineScope(source, start, end)
  if (scope.empty) return { source, selStart: start, selEnd: end }
  const first = lineStartAt(source, start)
  const last = lineEndAt(source, end)
  const lines = source.slice(first, last).split('\n')
  const after = nextLineStart(source, last)
  const following = after > last ? source.slice(after, lineEndAt(source, after)) : undefined
  // Only the lines this press may really rewrite get a vote on whether the level is already on,
  // so a fence the selection reached over cannot hold the toggle the wrong way round.
  const levels: number[] = []
  let voteAt = first
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i]
    if (scope.writable(voteAt, t) && !isBlank(t) && !SETEXT_RE.test(t)) {
      levels.push(levelOf(t, i + 1 < lines.length ? lines[i + 1] : following))
    }
    voteAt += t.length + 1
  }
  const target: HeadingLevel = level !== 0 && levels.length > 0 && levels.every(l => l === level) ? 0 : level

  const flat = dropSetext(source, start, end)
  // WHY the WHOLE command asks what each line is, and not only "Normal text":
  //
  // Inside a fenced or indented code block, an HTML block or a raw band, `# x` is not a heading —
  // it is a line of somebody's sample. "Normal text" was guarded on that ground alone, because the
  // heading LEVELS were said to "only ever insert". They do not: the level branch below strips a
  // list marker or a task box before it writes its hashes, so h1 pressed inside a fence ate the
  // `- ` of a code sample. Worse, the two halves together made a trap of exactly the kind this
  // editor may not have — the hashes went in, and the one entry that could take them out again was
  // the guarded one, so the writer could not undo with the control they had just pressed. Both
  // directions are no-ops inside code now.
  //
  // The guard is read on the document the rewrite really runs over: `dropSetext` may have cut an
  // underline out, and every offset below it has moved. When it cut nothing the two documents are
  // the same string, and the scope already built is the right one.
  // Taking the heading syntax off a line takes away the one thing keeping it apart from the line
  // under it. Two adjacent lines of prose are ONE paragraph to markdown, so the writer's next
  // paragraph was absorbed into the heading they had just turned back into prose —
  // `<p>title<br/>body</p>` where there had been two blocks, with nothing on screen to say so.
  //
  // THE HASHES COUNT, not only a setext underline, and that is this wave's correction. The gesture
  // is the second one of the first minute: type a title, press Heading 1, press Enter — a heading
  // is no list to continue, so the break is the browser's own — type the first sentence, and meet
  // `# Title\nThe party arrives.` Then change your mind. Only the setext spelling was separated,
  // so the commonest spelling of the very same gesture went on merging two blocks into one.
  //
  // WHAT IT COSTS, stated plainly, because the previous wave weighed it the other way. `# title` +
  // `body` is byte for byte what `title\nbody` becomes when its first line is made a heading, so
  // h1 pressed twice on one hard-wrapped paragraph now gives back `title\n\nbody` rather than the
  // document it started from. That is not a toggle losing its return: it is the FORWARD press that
  // was lossy. Making the first line of a hard-wrapped paragraph a heading already ends that
  // paragraph at the hashes, so what the document says afterwards is "a heading, then a paragraph"
  // — and two paragraphs is the honest reading of taking the heading off. The merge it replaces
  // was a block the writer could neither see nor get back.
  //
  // The scope of the document the rewrite really runs over: `dropSetext` may have cut an underline
  // out, and every offset below it has moved.
  const inner = flat.source === source ? scope : lineScope(flat.source, flat.sel[0], flat.sel[1])
  // Does this press really take hashes off the LAST line it may write on? That is the line the
  // paragraph below would be absorbed into, so that is the line which decides.
  const tailStart = lineStartAt(flat.source, flat.sel[1])
  const tailText = flat.source.slice(tailStart, lineEndAt(flat.source, flat.sel[1]))
  const unheads = inner.writable(tailStart, tailText) && ATX_RE.test(tailText.slice(quoteLead(tailText).length))
  const merges = target === 0 && (flat.source !== source || unheads)
  // The document the rewrite really runs over, which is what `at` indexes and therefore what
  // {@link keepAbove} has to read the line above out of.
  const doc = openBelow(flat.source, flat.sel[1], merges)
  const guard = doc === flat.source ? inner : lineScope(doc, flat.sel[0], flat.sel[1])
  return rewriteLines(doc, flat.sel[0], flat.sel[1], (text, _index, _lines, at) => {
    if (!guard.writable(at, text)) return text
    if (isBlank(text) && !scope.blankTarget) return text
    const lead = quoteLead(text)
    const rest = text.slice(lead.length)
    const atx = ATX_RE.exec(rest)
    // "Normal text" clears HEADING syntax and NOTHING else. It used to share the prefix-stripping
    // below with the heading levels, so it ate a list marker or a task box — and the style menu
    // shows it as the entry already selected on every non-heading line, so a writer was picking
    // what looked like a no-op and losing bytes. A line carrying no heading syntax now comes back
    // byte for byte. The setext underline is heading syntax too, and `dropSetext` has taken it.
    // Taking the hashes off `# -` leaves `-`, which is a setext underline: "Normal text" could turn
    // the line ABOVE the one it was pressed on into a heading. See {@link separatorFor}.
    if (target === 0) return keepAbove(doc, at, text, atx ? lead + atx[1] + rest.slice(atx[0].length) : text)
    const list = listPrefix(rest)
    const body = atx ? rest.slice(atx[0].length) : list.kind === 'none' ? rest.replace(/^ {0,3}/, '') : rest.slice(list.length)
    return keepAbove(doc, at, text, lead + '#'.repeat(target) + ' ' + body)
  })
}

/** One heading button, bound to its level: `headingCommand(2)` is the H2 action. */
export const headingCommand = (level: HeadingLevel): MarkdownCommand => (source, selStart, selEnd) =>
  heading(source, selStart, selEnd, level)

/**
 * Replace whatever list marker a line has with `marker`, keeping its indent and its text.
 *
 * A blank line has no marker and no text, so it simply takes the marker after whatever whitespace
 * it already held — going through `listPrefix` would copy that whitespace twice.
 */
function setListMarker(text: string, marker: string): string {
  if (isBlank(text)) {
    // The text of a blank line can still END with the carriage return of a CRLF pair: `rewriteLines`
    // cuts the document on the line feed alone, so the CR of every line but the last stays on it.
    // Appending after it left `\r- ` — a lone carriage return, the one line ending this editor
    // cannot read back, and the fault this gate's own invariant exists to catch. The marker goes in
    // FRONT of the carriage return, which is where the writer's caret is.
    const keep = text.endsWith('\r') ? text.length - 1 : text.length
    return text.slice(0, keep) + marker + text.slice(keep)
  }
  const p = listPrefix(text)
  return p.indent + marker + text.slice(p.length)
}

/**
 * The line break to write in FRONT of a line a command is about to write, so that line cannot
 * underline the line above it.
 *
 * WHY any of this is needed. Markdown has two constructs that bind UPWARDS — a setext underline
 * and a table delimiter row — and `---`, `-` and a bare `- ` are all three of them at once. So a
 * control that writes one on the line under a paragraph does not draw a rule and does not start a
 * list: it silently turns the paragraph the writer has just typed into a Heading 2, and nothing at
 * all appears where they pressed. The two ordinary gestures land exactly there — the caret on the
 * blank line between two paragraphs ("put a divider here", "start a list here"), and Enter at the
 * end of a paragraph followed by Bulleted, which is how every list in a new note begins.
 *
 * It is invisible to a check that compares bytes, because the command's own bytes are correct and
 * sit where they are allowed to sit. What it rewrites is the MEANING of a line it never touched.
 * `tools/md-commands.mjs` re-reads every command's output as a document for this reason.
 *
 * The answer is the blank line that separates the two — the same byte {@link continueList} writes
 * to end a list. It goes ABOVE the written line, so the line the writer acted on is still the only
 * line that changes and the paragraph above keeps every byte it had.
 *
 * @param source The document the command was handed.
 * @param lineStart Where the line being written begins, as an offset in `source`.
 * @param written The text the command is about to put on that line.
 * @returns The break to write in front of it, or `''` when it can underline nothing.
 */
function separatorFor(source: string, lineStart: number, written: string): string {
  // `rewriteLines` cuts the document on the line feed alone, so in a CRLF document the carriage
  // return stays on the line's own text. No reader sees it, so the shape test may not either.
  if (!SETEXT_RE.test(written.replace(/\r$/, ''))) return ''
  if (lineStart === 0) return ''
  const prevStart = lineStartAt(source, lineStart - 1)
  const prev = source.slice(prevStart, lineEndAt(source, prevStart))
  return isParagraphish(prev) ? breakAt(source, lineStart) : ''
}

/**
 * Open a blank line UNDER the lines a marker is about to be written on, when the line below would
 * otherwise be read as the new item's own text.
 *
 * The mirror of {@link separatorFor}, and it turns up in the same gesture. A marker written on a
 * blank line carries no text of its own, so markdown reads the next line as that item's content —
 * `splitBlocks('- \nSecond para.')` is ONE list block. Pressing Bulleted on the blank line between
 * two paragraphs therefore swallowed the second paragraph into the bullet the writer had just
 * started, and Quote did the same thing with a lazy continuation line.
 *
 * The break goes in BEFORE the command runs, at the end of the last line it will write on. That is
 * past the selection, so every offset the command works with is unchanged and the caret still lands
 * on the marker it just made.
 *
 * Only the blank-line case can do this: a marker written on a line that HAS text gives the item its
 * own content, and the line below is then an ordinary neighbour.
 *
 * The heading entries need the same byte for a reason of their own. "Normal text" takes away the
 * one thing holding a line apart from the line under it — its hashes, or the setext underline
 * {@link dropSetext} has just cut — and two of the writer's blocks then read as one paragraph.
 *
 * @param source The document the command was handed.
 * @param end Where the command's line range ends.
 * @param needed Whether this command can really be absorbed by the line below.
 */
function openBelow(source: string, end: number, needed: boolean): string {
  if (!needed) return source
  const lineEnd = lineEndAt(source, end)
  const next = nextLineStart(source, lineEnd)
  if (next === lineEnd) return source
  // Only ordinary prose is absorbed. A heading, a fence, a rule or another list item below
  // interrupts, so it is already a block of its own and needs nothing.
  if (!isParagraphish(source.slice(next, lineEndAt(source, next)))) return source
  return source.slice(0, lineEnd) + breakAt(source, lineEnd) + source.slice(lineEnd)
}

/**
 * Keep the separator in front of a line a command really rewrote.
 *
 * A line the command COPIED THROUGH gets nothing: a `---` the writer typed themselves is already
 * doing whatever it does, and pushing a blank line in front of it would rewrite their document on
 * a press that was about some other line entirely.
 */
function keepAbove(source: string, at: number, text: string, written: string): string {
  return written === text ? text : separatorFor(source, at, written) + written
}

/**
 * Does a protected span reach the line `[at, to)`?
 *
 * The test is an OVERLAP, not "is the line's first byte inside the span". A fence nested in a
 * quote begins after the `> ` of its own opening line, so that line's start sits outside the very
 * span the line belongs to; a zero-length blank line inside a fence would likewise fall between
 * the ends. Either miss puts a marker into somebody's code.
 */
function overlaps(span: { start: number; end: number }, at: number, to: number): boolean {
  return span.start <= at ? span.end > at : span.start < to
}

/** Is the line that begins at `at` one a line command must copy through byte for byte? */
function protectedLine(source: string, at: number, text: string): boolean {
  return protectedSpans(source).some(s => overlaps(s, at, at + text.length))
}

/**
 * What a command that works by whole LINES may do to the lines one selection touches.
 *
 * Every block button used to ask two separate questions of the shape of a line and of the caret's
 * own block, and both answers were blind in the same place. A selection reaches over blocks the
 * caret is not in — Ctrl+A is one press — so the guard that read the caret's block said
 * "paragraph" while the selection also covered front matter, a pipe table and a fence, and all
 * three were rewritten line by line. Asking {@link protectedSpans} once, and then asking it about
 * each LINE, answers for the whole selection and for code nested inside a list item or a quote at
 * the same time.
 */
interface LineScope {
  /**
   * May the command write on the line beginning at this offset? `text` is that line's own text,
   * with no line break, which is what bounds the overlap.
   */
  writable: (at: number, text: string) => boolean
  /** The text of every line the command may write on that is not blank. */
  texts: string[]
  /**
   * Does this command have to write on a BLANK line?
   *
   * The block buttons leave blank lines alone, which is right whenever the selection also holds
   * text: the empty line between two paragraphs is not an item the writer asked for. But when
   * NOTHING it may write on has text, that blank line is the only line there is — a brand-new
   * note, or the empty line under the last paragraph — and it is exactly what the writer meant.
   * Skipping it made all five block buttons silent on the commonest document of all, the empty
   * one; taking it without asking {@link LineScope.writable} first wrote markers onto the blank
   * lines INSIDE a fence, front matter and an HTML block, which is the same fault in the mirror.
   */
  blankTarget: boolean
  /** True when the selection touches no line the command may write on at all. */
  empty: boolean
}

/** Read the lines a selection touches, and what may be done to each of them. */
function lineScope(source: string, start: number, end: number): LineScope {
  const spans = protectedSpans(source)
  const writable = (at: number, text: string) => !spans.some(s => overlaps(s, at, at + text.length))
  const texts: string[] = []
  let open = 0
  let at = lineStartAt(source, start)
  for (const text of source.slice(at, lineEndAt(source, end)).split('\n')) {
    if (writable(at, text)) {
      open++
      if (!isBlank(text)) texts.push(text)
    }
    at += text.length + 1
  }
  return { writable, texts, blankTarget: open > 0 && texts.length === 0, empty: open === 0 }
}

/**
 * Turn the touched lines into a `- ` bullet list, or back into plain lines when they all already
 * are one. An ordered item or a task item becomes a plain bullet; blank lines are left alone.
 */
export const toggleBulletList: MarkdownCommand = (source, selStart, selEnd) => {
  const [start, end] = lineRange(source, selStart, selEnd)
  const scope = lineScope(source, start, end)
  if (scope.empty) return { source, selStart: start, selEnd: end }
  const on = scope.texts.length > 0 && scope.texts.every(t => listPrefix(t).kind === 'bullet')
  const doc = on ? source : openBelow(source, end, scope.blankTarget)
  return rewriteLines(doc, start, end, (text, _index, _lines, at) => {
    if (!scope.writable(at, text)) return text
    if (isBlank(text) && !scope.blankTarget) return text
    const p = listPrefix(text)
    const out = on
      ? p.indent + text.slice(p.length)
      : setListMarker(text, `${p.kind === 'bullet' || p.kind === 'task' ? p.bullet : '-'} `)
    // A bare `- ` is a setext underline as well as a list marker, so on the blank line under a
    // paragraph this button used to make a Heading 2 and no list at all. See {@link separatorFor}.
    return keepAbove(doc, at, text, out)
  })
}

/**
 * Turn the touched lines into a `1.` ordered list, numbered from 1 — or on from the item above
 * the selection when the selection continues a list — or back into plain lines when they all
 * already are one.
 */
export const toggleOrderedList: MarkdownCommand = (source, selStart, selEnd) => {
  const [start, end] = lineRange(source, selStart, selEnd)
  const scope = lineScope(source, start, end)
  if (scope.empty) return { source, selStart: start, selEnd: end }
  const on = scope.texts.length > 0 && scope.texts.every(t => listPrefix(t).kind === 'ordered')
  const first = lineStartAt(source, start)
  const above = first > 0 ? source.slice(lineStartAt(source, first - 1), first - 1) : ''
  const carry = ORDERED_RE.exec(above)
  let n = carry ? Number(carry[2]) + 1 : 1
  const doc = on ? source : openBelow(source, end, scope.blankTarget)
  return rewriteLines(doc, start, end, (text, _index, _lines, at) => {
    // The count moves only on a line that really takes a number, so a fence the selection reached
    // over leaves no gap in the numbering.
    if (!scope.writable(at, text)) return text
    if (isBlank(text) && !scope.blankTarget) return text
    const p = listPrefix(text)
    const out = on ? p.indent + text.slice(p.length) : setListMarker(text, `${n++}. `)
    return keepAbove(doc, at, text, out)
  })
}

/**
 * Turn the touched lines into `- [ ]` task items, or back into plain lines when they all already
 * are. An existing bullet character is kept, so a `*` list becomes `* [ ]`.
 */
export const toggleTaskItem: MarkdownCommand = (source, selStart, selEnd) => {
  const [start, end] = lineRange(source, selStart, selEnd)
  const scope = lineScope(source, start, end)
  if (scope.empty) return { source, selStart: start, selEnd: end }
  const on = scope.texts.length > 0 && scope.texts.every(t => listPrefix(t).kind === 'task')
  const doc = on ? source : openBelow(source, end, scope.blankTarget)
  return rewriteLines(doc, start, end, (text, _index, _lines, at) => {
    if (!scope.writable(at, text)) return text
    if (isBlank(text) && !scope.blankTarget) return text
    const p = listPrefix(text)
    const out = on ? p.indent + text.slice(p.length) : setListMarker(text, `${p.bullet || '-'} [ ] `)
    return keepAbove(doc, at, text, out)
  })
}

/**
 * Tick or untick the task item at `offset` — what a click on the painted checkbox does. Only the
 * one character between the brackets changes; a line that is not a task item comes back untouched.
 * @param source The document.
 * @param offset Any offset on the item's line.
 * @param checked Force a state; by default the current one is flipped.
 */
export function toggleTaskChecked(source: string, offset: number, checked?: boolean): MarkdownEdit {
  const at = outOfCrlf(source, clamp(offset, 0, source.length))
  const lineStart = lineStartAt(source, at)
  const line = source.slice(lineStart, lineEndAt(source, at))
  const task = TASK_BOX_RE.exec(line)
  if (!task) return { source, selStart: at, selEnd: at }
  // A box inside a fenced or indented code block is one the painter never draws: there it is two
  // brackets in somebody's markdown sample. No click could reach it, but Ctrl+Enter could, and it
  // changed a byte of their code for a checkbox that was not on the page.
  if (protectedLine(source, lineStart, line)) return { source, selStart: at, selEnd: at }
  const box = lineStart + task[1].length + task[2].length + 1
  const next = (checked ?? task[3] === ' ') ? 'x' : ' '
  return { source: source.slice(0, box) + next + source.slice(box + 1), selStart: at, selEnd: at }
}

/**
 * Continue the list or the quote the caret is in — what Enter does in every word processor.
 *
 * The next item carries the same indent, the same quote depth and the same marker, with an ordered
 * number one higher and a task box unticked. Enter on an item that has no text ENDS the list
 * instead of making another empty one, one level per press: the list marker goes first, then the
 * quote, which is the ladder a writer expects to walk out on.
 *
 * Nothing below the caret is renumbered. The items under it are the writer's own bytes, and
 * markdown numbers an ordered list from its first item when it is read anyway.
 *
 * @param source The document.
 * @param selStart Selection start.
 * @param selEnd Selection end; the selection is replaced, as typing would replace it.
 * @returns The edit, or `null` when the press means nothing special — a plain paragraph, or a
 *   caret standing inside the marker itself — and the plain line break the browser makes is right.
 */
export function continueList(source: string, selStart: number, selEnd: number): MarkdownEdit | null {
  const [start, end] = order(source, selStart, selEnd)
  const lineStart = lineStartAt(source, start)
  const textEnd = lineEndAt(source, start)

  // WHY what the line SITS IN is read before the line itself is: `- `, `1. ` and `> ` are ordinary
  // TEXT inside a fenced block, an indented code block, an HTML block or a footnote, and a writer
  // pressing Enter there is writing code, not a list. Reading the line on its own wrote list and
  // quote markers into people's code samples — and DELETED the line outright when what followed
  // the marker was blank.
  //
  // `protectedSpans` is asked rather than the caret's own top-level block, because the block a
  // fence sits in is so often a LIST: a ``` block indented under a bullet, or one inside a quote,
  // is the commonest shape there is in a session note, and a partition read at the top level calls
  // the whole of it `list` and waves Enter straight through into the code.
  if (protectedLine(source, lineStart, source.slice(lineStart, textEnd))) return null

  const m = CONTINUE_RE.exec(source.slice(lineStart, textEnd))
  if (!m) return null
  const indent = m[1]
  const quote = m[2]
  const marker = m[3] ?? ''
  const box = m[4] ?? ''
  if (quote === '' && marker === '') return null
  const prefixEnd = lineStart + m[0].length
  // Standing inside the marker is not standing at the end of an item: the writer is in front of
  // their own text, so the ordinary line break is what they asked for.
  if (start < prefixEnd) return null

  if (start === end && source.slice(prefixEnd, textEnd).trim() === '') {
    // An empty item is the writer asking to LEAVE, one rung per press.
    // Rung 1: a nested item walks out one level and stays an item.
    const outer = marker === '' ? null : outerIndent(source, lineStart, indent)
    if (outer !== null) {
      const written = outer + quote + marker
      const caret = lineStart + written.length
      return { source: source.slice(0, lineStart) + written + source.slice(textEnd), selStart: caret, selEnd: caret }
    }
    // Rung 2: the marker goes, then one quote level per press. When nothing is left the line is
    // emptied outright — leftover indent on an empty line is invisible, and four spaces of it would
    // turn the writer's next sentence into indented code.
    const rest = marker === '' ? quoteLevels(quote).slice(0, -1).join('') : quote
    const kept = rest === '' ? '' : indent + rest
    // WHY a line break may be added here: clearing the marker empties the line, but an empty line
    // does not end the list. The moment the writer types, their sentence sits directly under the
    // item and markdown reads it as a lazy continuation — `splitBlocks` calls `- one\nNext` ONE
    // list block, which is the whole bug. A BLANK line between the last item and the caret is what
    // actually ends the list, so one is left behind unless there is already one there.
    //
    // It goes ABOVE the emptied line, and that is the whole of the fix. Writing it BELOW, and only
    // on the last line of the document, is what the previous wave did: in the middle of a note the
    // emptied line was then called the separator and the caret was left standing ON it, so the
    // writer's next sentence was typed INTO the blank line that was ending the list and was
    // absorbed into the last bullet again — the very fault the change was made to close, still
    // firing one line further on. With the break above, the caret is always on a line below a
    // blank one, and there is never a second empty line to account for.
    const close = kept === '' && !blankAbove(source, lineStart) ? breakAt(source, textEnd) : ''
    const caret = lineStart + close.length + kept.length
    return {
      source: source.slice(0, lineStart) + close + kept + source.slice(textEnd),
      selStart: caret,
      selEnd: caret,
    }
  }

  const written = indent + quote + nextMarker(marker) + box.replace(/\[[xX]\]/, '[ ]')
  const insert = breakAt(source, textEnd) + written
  const caret = start + insert.length
  return { source: source.slice(0, start) + insert + source.slice(end), selStart: caret, selEnd: caret }
}

/** The `>` levels of a quote prefix, as the units {@link CONTINUE_RE} matched. */
const quoteLevels = (quote: string) => quote.match(/>[ \t]?/g) ?? []

/**
 * The indent one level out from the item the caret is in, or `null` when there is no level to walk
 * out to.
 *
 * A level is not a fixed number of spaces — it is whatever the writer's own outer item used — so
 * the enclosing item is read out of the document rather than guessed at. An indented item with no
 * outer item is not nested at all (markdown reads up to three leading spaces as the margin), so it
 * answers `null` and the caller ends the list rather than shuffling the marker left.
 */
function outerIndent(source: string, lineStart: number, indent: string): string | null {
  if (indent === '') return null
  for (let at = lineStart; at > 0;) {
    at = lineStartAt(source, at - 1)
    const text = source.slice(at, lineEndAt(source, at))
    // A blank line does not end a list — a loose list is full of them — so keep walking past it.
    if (!isBlank(text)) {
      const m = CONTINUE_RE.exec(text)
      const above = m?.[3] ?? ''
      // A line that is not an item at all: the list starts here, so there is nothing outside it.
      if (above === '') return null
      if (m![1].length < indent.length) return m![1]
    }
    if (at === 0) break
  }
  return null
}

/** Is the line in front of this one blank, or is there none? Then what is above is already closed. */
function blankAbove(source: string, lineStart: number): boolean {
  if (lineStart === 0) return true
  const prev = lineStartAt(source, lineStart - 1)
  return isBlank(source.slice(prev, lineEndAt(source, prev)))
}

/** The marker the next item takes: a number one higher, or the same bullet the writer chose. */
function nextMarker(marker: string): string {
  const ordered = /^(\d{1,9})([.)])([ \t]+)$/.exec(marker)
  return ordered ? `${Number(ordered[1]) + 1}${ordered[2]}${ordered[3]}` : marker
}

/**
 * Add a `> ` quote level to the touched lines, or take one away when they all already have one,
 * so the button toggles. One level moves per press, which is what keeps it symmetric: a nested
 * `> > ` quote loses its outer level first. Blank lines are left alone.
 */
export const toggleQuote: MarkdownCommand = (source, selStart, selEnd) => {
  const [start, end] = lineRange(source, selStart, selEnd)
  const scope = lineScope(source, start, end)
  if (scope.empty) return { source, selStart: start, selEnd: end }
  const on = scope.texts.length > 0 && scope.texts.every(t => QUOTE_RE.test(t))
  const doc = on ? source : openBelow(source, end, scope.blankTarget)
  return rewriteLines(doc, start, end, (text, _index, _lines, at) => {
    if (!scope.writable(at, text)) return text
    if (isBlank(text) && !scope.blankTarget) return text
    const q = QUOTE_RE.exec(text)
    const out = on && q ? q[1] + text.slice(q[0].length) : '> ' + text
    return keepAbove(doc, at, text, out)
  })
}

/* ------------------------------------------------------------------ fences and rules */

/**
 * The fence markers a line carries, whatever container it stands in.
 *
 * `FENCE_RE` allows three columns of indent and nothing else, so on its own it cannot see the
 * fence of a quoted or a listed code block — `> ```sh` and `  ```sh`, the two commonest spellings
 * there are in a session note. The `>` levels and the item's indent are stepped over first.
 */
function fenceMarkers(text: string): { marker: string; info: string } | null {
  const lead = /^[ \t]*(?:>[ \t]?)*[ \t]*/.exec(text)![0]
  const fence = FENCE_RE.exec(text.slice(lead.length))
  return fence ? { marker: fence[2], info: fence[3] } : null
}

/** The offset just past a block's own last character, its trailing line break not counted. */
function lastTextOf(span: Block): number {
  return span.end - (span.text.endsWith('\r\n') ? 2 : span.text.endsWith('\n') ? 1 : 0)
}

/**
 * Take the two fence LINES off a code block, wherever in the document it sits, and copy the code
 * between them through byte for byte.
 *
 * The whole line goes, the container's own prefix with it, so a fence inside a quote leaves quoted
 * prose behind rather than a `> ` with nothing after it.
 *
 * @returns `null` when the block's first line does not read as a fence at all — the answer "this
 *   is not a thing to unwrap", rather than a guess at what to cut.
 */
function unwrapFence(source: string, span: Block, sel: [number, number]): MarkdownEdit | null {
  const openStart = lineStartAt(source, span.start)
  const openEnd = lineEndAt(source, openStart)
  const open = fenceMarkers(source.slice(openStart, openEnd))
  if (open === null) return null
  const closeStart = lineStartAt(source, lastTextOf(span))
  const closeEnd = lineEndAt(source, closeStart)
  const close = closeStart > openStart ? fenceMarkers(source.slice(closeStart, closeEnd)) : null
  let out = source
  let at: [number, number] = sel
  // The closing line goes first, so the opening cut still stands where it was measured. An
  // UNCLOSED fence has no closing line — its block runs to the end of the document — and then
  // only the opening line is taken, which is what taking off the block the writer opened means.
  if (close && close.marker[0] === open.marker[0] && close.marker.length >= open.marker.length && close.info.trim() === '') {
    // The line break in front of the closing fence goes with it — both bytes of it in a CRLF
    // document, because half a pair left behind is a line ending nothing can read.
    const before = source.slice(closeStart - 2, closeStart) === '\r\n' ? closeStart - 2 : closeStart - 1
    const closed = cut(out, before, closeEnd, at)
    out = closed.source
    at = closed.sel
  }
  const opened = cut(out, openStart, Math.min(nextLineStart(source, openEnd), out.length), at)
  return { source: opened.source, selStart: opened.sel[0], selEnd: opened.sel[1] }
}

/** How wide the first `upto` characters of a line are, in columns. Tabs move to the next stop of four. */
function columnsOf(text: string, upto: number): number {
  let width = 0
  for (let i = 0; i < upto && i < text.length; i++) width += text[i] === '\t' ? 4 - (width % 4) : 1
  return width
}

/** How many characters of a whitespace run fit inside `width` columns. */
function keepColumns(run: string, width: number): number {
  let at = 0
  let seen = 0
  while (at < run.length) {
    const step = run[at] === '\t' ? 4 - (seen % 4) : 1
    if (seen + step > width) break
    seen += step
    at++
  }
  return at
}

/**
 * Take the four columns of indent off a code block written as an INDENT — the other way markdown
 * spells a code block, and the way a session note falls into one by accident.
 *
 * The press used to wrap such a block in a NEW pair of fence lines, written at column zero: under
 * a bullet that cut the item in half and the code stayed code, marked twice over. Four columns
 * come off each line instead, counted the way markdown counts them, so a block nested under a
 * bullet lands back on that item's own content indent and not at the margin.
 */
function outdentCode(source: string, span: Block, sel: [number, number]): MarkdownEdit {
  const starts: number[] = []
  const last = lastTextOf(span)
  let at = lineStartAt(source, span.start)
  for (;;) {
    starts.push(at)
    const next = nextLineStart(source, lineEndAt(source, at))
    if (next <= at || next > last) break
    at = next
  }
  let out = source
  let held: [number, number] = sel
  // From the last line up, so every offset measured on `source` is still the right one.
  for (let i = starts.length - 1; i >= 0; i--) {
    const lineStart = starts[i]
    const run = /^[ \t]*/.exec(source.slice(lineStart, lineEndAt(source, lineStart)))![0]
    const keep = keepColumns(run, Math.max(0, columnsOf(run, run.length) - 4))
    if (keep === run.length) continue
    const done = cut(out, lineStart + keep, lineStart + run.length, held)
    out = done.source
    held = done.sel
  }
  return { source: out, selStart: held[0], selEnd: held[1] }
}

/**
 * Wrap the touched lines in a ``` fence, or take the code block away when the press is standing
 * inside one. Only the two fence lines are added or removed — the code between them is copied
 * through byte for byte.
 *
 * WHAT THE PRESS IS STANDING IN is asked of {@link protectedSpans}, the partition every line
 * command asks, and no longer of a scan of the document's own fence lines. That scan could see a
 * fence at the left margin and nothing else, so the two nested spellings a session note is full of
 * were invisible to it: inside `> ```sh` it found no fence at all and wrapped the quoted line in a
 * SECOND pair, and inside four-space code under a bullet it wrote fence lines at column zero
 * through the middle of the item. Front matter, a table and the other raw bands are in the same
 * list, and nothing may be written into those at all.
 * @param source The document.
 * @param selStart Selection start.
 * @param selEnd Selection end.
 * @param info The info string written after the opening fence, e.g. `ts`. Default none.
 */
export function toggleCodeFence(source: string, selStart: number, selEnd: number, info = ''): MarkdownEdit {
  const [start, end] = lineRange(source, selStart, selEnd)
  // The span has to HOLD the press, not merely meet it: a selection over a whole note that happens
  // to carry a fence is a writer asking for all of it to become code, and taking their one fence
  // off instead would answer a question nobody asked. It is measured from the span's own first
  // LINE, so a caret on the `> ` in front of a quoted fence is inside that fence too — and to its
  // last CHARACTER, not to the end of the block. A block ends past its own trailing line break, so
  // `end <= s.end` also said yes to the caret on the blank line UNDER a code block: pressing Code
  // block on the empty line after a fence took that fence off instead of opening a new one, which
  // is a rewrite of bytes the writer was not standing in. `md-fidelity` caught it, and it is the
  // reason this test is written against {@link lastTextOf} rather than against `s.end`.
  const held = protectedSpans(source).find(s => lineStartAt(source, s.start) <= start && end <= lastTextOf(s))
  if (held) {
    if (held.kind === 'fence') return unwrapFence(source, held, [start, end]) ?? { source, selStart: start, selEnd: end }
    if (held.kind === 'indented-code') return outdentCode(source, held, [start, end])
    return { source, selStart: start, selEnd: end }
  }
  const first = lineStartAt(source, start)
  const last = lineEndAt(source, end)
  const br = breakAt(source, last)
  const open = '```' + info + br
  const out = source.slice(0, first) + open + source.slice(first, last) + br + '```' + source.slice(last)
  return { source: out, selStart: start + open.length, selEnd: end + open.length }
}

/**
 * Put a `---` rule on a line of its own, at the boundary the CARET names, and leave the caret on a
 * line the writer can go on typing on.
 *
 * WHERE THE RULE GOES. It used to go under the line the SELECTION ENDS on, and that is the wrong
 * end of the commonest press there is. A rule is the gesture for "new scene", so a writer reaches
 * for it with their caret in the scene they have just begun — at the head of it, or somewhere in
 * its first sentence — and under-the-last-line drew the rule beneath BOTH scenes, at the foot of
 * the note, where it separates nothing. Where the caret IS decides instead:
 *
 * - a blank line is where the rule is written, because that is the line the writer opened for it;
 * - the very START of a written line puts the rule ABOVE that line: the caret stands at the head
 *   of the new scene, and the boundary it names is the one in front of it;
 * - anywhere else on a written line puts the rule under that line, which is where the writer has
 *   stopped writing. The end of a note's last line is that same gesture, and it still lands at the
 *   foot of the note with a line to type on underneath.
 *
 * A selection is not a caret and is left as it was: it names TEXT, so the rule goes under it.
 *
 * THE CARET IS NEVER LEFT ON THE RULE. It used to be left at the end of the dashes, so the next
 * word the writer typed landed against them — `---Night falls.` is a paragraph, and the rule they
 * had just drawn was gone from the page with nothing to say so.
 */
export const insertHorizontalRule: MarkdownCommand = (source, selStart, selEnd) => {
  const [start, end] = lineRange(source, selStart, selEnd)
  const lineStart = lineStartAt(source, end)
  const lineEnd = lineEndAt(source, end)
  const text = source.slice(lineStart, lineEnd)
  // A rule is a line of markdown like any other, so it may not be written into a fence, indented
  // code, a table or front matter: there, three dashes are three characters of somebody's program
  // or table. Every command that works by lines has asked this since `lineScope` was written; this
  // one never did, and put a whole rule through the middle of a shell sample nested under a bullet.
  if (protectedLine(source, lineStart, text)) return { source, selStart: start, selEnd: end }
  // The document's own line ending, so a rule added to a CRLF document does not leave it with two
  // kinds of ending — and so the splice at the end of the line never lands inside a pair.
  const br = breakAt(source, lineEnd)
  if (isBlank(text)) {
    // A blank line directly under a paragraph is the commonest place there is to ask for a rule,
    // and writing `---` there made the paragraph a Heading 2 instead. See {@link separatorFor}.
    const lead = separatorFor(source, lineStart, '---')
    const step = source.startsWith('\r\n', lineEnd) ? 2 : source[lineEnd] === '\n' ? 1 : 0
    const below = lineEnd + step
    // The line the caret lands on: the blank one already under the rule, or one opened for it.
    const gap = step > 0 && isBlank(source.slice(below, lineEndAt(source, below))) ? '' : br
    const caret = lineStart + lead.length + 3 + (gap === '' ? step : gap.length)
    return { source: source.slice(0, lineStart) + lead + '---' + gap + source.slice(lineEnd), selStart: caret, selEnd: caret }
  }
  // THE HEAD OF A WRITTEN LINE — with two places it may not be taken.
  //
  // The first is the head of the FIRST line. A document that opens with three dashes and carries
  // three more anywhere below is FRONT MATTER, so a rule written there would swallow the writer's
  // opening scenes into a raw band.
  //
  // The second is a line that does not BEGIN its block, and it was measured after this branch was
  // written: a setext heading is TWO lines, its text and the `===` or `---` under it, so a rule
  // written above the underline lands inside the heading and cuts it in half. Measured —
  //     'Title\n=====\n\nBody.'   reads setext, blank, paragraph
  //   became
  //     'Title\n\n---\n=====\n\nBody.'  which reads paragraph, blank, rule, paragraph, blank, paragraph
  // so the writer's heading was gone and its `=====` printed on the page as body text.
  //
  // The question is put to the PARTITION rather than to the line's own shape, per the rule at the
  // top of this file, and it is asked by OUTCOME rather than by kind: write the rule, then ask
  // whether the text ABOVE it still reads as what it was. That is the same question
  // `blocksKeptTheirKind` puts to every command in tools/md-commands.mjs, asked here before the
  // edit is returned.
  //
  // Asking it by outcome matters, because the obvious guard is wrong. "The line must BEGIN its
  // block" refuses far too much: `para\r\nnext` is ONE paragraph with a soft line break, so `next`
  // begins no block, yet a rule above it merely splits a paragraph in two and destroys nothing.
  // md-commands caught exactly that — `crlf: a rule above a line takes the document's own line
  // endings` went red — which is the gate doing its job on me. Splitting a paragraph is safe;
  // splitting a setext heading is not. Outcome tells the two apart, and it covers definition lists,
  // footnotes and link definitions without anybody enumerating which kinds are fragile.
  //
  // Falling through writes the rule under the line instead, which is where it went before this
  // branch existed, so the heading survives.
  const kindAbove = (text: string) =>
    lineStart > 0 ? splitBlocks(text).find(b => b.start <= lineStart - 1 && lineStart - 1 < b.end)?.kind : undefined
  if (start === end && end === lineStart && lineStart > 0) {
    const ins = separatorFor(source, lineStart, '---') + '---' + br
    const next = source.slice(0, lineStart) + ins + source.slice(lineStart)
    if (kindAbove(source) === kindAbove(next)) {
      const caret = lineStart + ins.length
      return { source: next, selStart: caret, selEnd: caret }
    }
  }
  const tail = source.slice(lineEnd)
  const rule = br + br + '---' + br
  const gap = startsWithBreak(tail) ? '' : br
  const caret = lineEnd + rule.length + gap.length
  return { source: source.slice(0, lineEnd) + rule + gap + tail, selStart: caret, selEnd: caret }
}
