/**
 * The projection: which bytes of a markdown block the writer sees, how each
 * visible byte is painted, and how a caret position moves between the source
 * and the painted text.
 *
 * There is no serializer here, and there must never be one. The editor splices
 * the writer's own keystrokes into the original bytes. This module only LABELS
 * those bytes, so text the writer did not touch is never rewritten.
 *
 * Two rules hold over every block, and `tools/md-projection.mjs` proves them
 * over the fixture corpus:
 *
 * 1. **The maps go both ways at every offset.** `toSource` then `toPainted`
 *    gives the painted offset back, for every painted offset. `toPainted` then
 *    `toSource` lands on the one source offset that stands for that painted
 *    position, and going round again does not move.
 * 2. **Hiding a marker never changes the line count.** No `\n` is ever hidden,
 *    so a block is the same height with its markers hidden and with them shown.
 *    The block under the caret can show its source without the page moving.
 *
 * One character is hidden in EVERY kind, raw ones included: the carriage return
 * of a CRLF pair. A `<textarea>` never shows it, because the HTML specification
 * normalises the value of a textarea to LF. A painted layer that kept the CR
 * would stop lining up with the textarea over it, and the caret would drift by
 * one character for every line above it. Hiding it also gives the editor the
 * conversion it needs to splice into a CRLF document without changing the
 * writer's line endings. A LONE carriage return, the line ending of a 1990s Mac,
 * is not handled: it reads as an ordinary character in the middle of a line.
 *
 * The painted classes (`lib-mde__*`) and every colour, weight and size belong to
 * the component and its stylesheet. This module only names the styles.
 */
import {
  splitBlocks, splitLines, isRawBlockKind, listItemMarker, quotePrefix, fenceOpen,
  type Block, type BlockKind,
} from './blocks'
import { isSafeUrl } from './safeUrl'

/** One way a run of painted text is drawn. */
export type InlineStyleName =
  /** Between `**` or `__`. The component draws it faux unless a probe says the family is metric-safe. */
  | 'bold'
  /** Between `*` or `_`. */
  | 'italic'
  /** Between `~~`. */
  | 'strike'
  /** A code span, a fenced block or indented code. A tinted band, never another font family. */
  | 'code'
  /** A link or an autolink. The run carries the destination in `href`. */
  | 'link'
  /**
   * The name of an image: its alt text, or its destination when it has no alt text. The `![`,
   * `](` and `)` around it are hidden, so the writer reads a named chip instead of syntax. The
   * run carries the destination in `href`.
   *
   * It is a CHIP and not a picture on purpose. An inline `<img>` has an advance width of its
   * own, and the `<textarea>` laid over this layer has none, so a real picture drawn in the text
   * would push every glyph after it away from the caret. Paint-only decoration is the whole
   * budget this layer has (see the contract at the top of `styles/mdeditor.css`).
   */
  | 'image'
  /**
   * The text of a heading that is one LINE of a block that is not a heading: `# Title` written
   * inside a quote or inside a list item, where markdown reads a heading and this editor cannot
   * paint one.
   *
   * It is a style of its own rather than `bold`, which is what it used to borrow, because the
   * toolbar reads these names to light its buttons: a line reading `> # x` holds no asterisk
   * anywhere, so a lit Bold button was a button that could not be pressed off — and pressing it
   * INSERTED a pair instead of removing one. It takes the same faux weight inline bold takes
   * (measured at 0.00px advance-width delta, tools/md-metrics.mjs); it may never take a SIZE,
   * because a size set on one line of a multi-line block moves the painted text and not the
   * textarea laid over it.
   */
  | 'headline'
  /** A marker that is being shown rather than hidden: a fence line, or any marker while the caret is in the block. */
  | 'marker'

/** A run of painted text that is drawn one way. The runs tile the painted text. */
export interface PaintedSpan {
  /** Offset of the first byte, in the block's painted text. */
  start: number
  /** Offset one past the last byte, in the block's painted text. */
  end: number
  /** Offset of the first byte in the whole document. */
  source: number
  /** How to draw it. Empty for plain text. Sorted, so the class list is stable. */
  styles: InlineStyleName[]
  /** For a `link` run: the destination. `#` when {@link isSafeUrl} turned it down, as the server does. */
  href?: string
}

/** One painted line of a block, and what the gutter draws beside it. */
export interface PaintedLine {
  /** Offset of the first byte of the line, in the block's painted text. */
  start: number
  /** Offset one past the last byte of the text, before the line break. */
  end: number
  /** For a list item: the marker to draw in the gutter, such as `-` or `2.`. */
  gutter?: string
  /** For a task item: whether the box is ticked. */
  task?: 'checked' | 'unchecked'
  /** For a quote line: how many `>` deep it is. */
  quoteDepth?: number
  /**
   * The heading level of THIS line, 1 to 6, when the line carries heading syntax the projection
   * hid: an ATX heading, a setext one, or a heading written inside a quote or a list item.
   *
   * Per line and not per block, because the toolbar reads it to say what the caret is in. A
   * heading BLOCK is one line plus its line break, so the caret can stand on the empty line after
   * the break — a line that is about to be a paragraph — and the block's own level is the wrong
   * answer there.
   */
  heading?: number
  /** For a list item: the width of its own indent, in columns, for nesting. */
  indent?: number
}

/** How to scan a block. */
export interface ScanOptions {
  /**
   * Show the markers instead of hiding them, painted with the `marker` style.
   *
   * The block under the caret is scanned this way: its painted layer then holds
   * the same bytes as its `<textarea>`, so the two layers line up character for
   * character. Both maps become the identity.
   */
  reveal?: boolean
}

/** Everything the component needs to draw one block and to move a caret in it. */
export interface BlockProjection {
  /** The block this came from. */
  block: Block
  /** What the block is. */
  kind: BlockKind
  /** True when the block is shown as raw source in a labelled band. */
  raw: boolean
  /** The band label for a raw block, such as `table`. */
  label?: string
  /** For a heading: 1 to 6. */
  level?: number
  /** For a fenced block: the info string, trimmed. It can name a language. */
  info?: string
  /** What the writer sees. The source with every hidden byte taken out. */
  text: string
  /** The runs of {@link text}, in order, with no gap and no overlap. */
  spans: PaintedSpan[]
  /** The painted lines, one for each source line of the block. */
  lines: PaintedLine[]
  /** `srcToPaint[i]` is the painted offset of document offset `block.start + i`. Length is the block size plus one. */
  srcToPaint: readonly number[]
  /** `paintToSrc[p]` is the block-relative source offset of painted offset `p`. Length is the painted size plus one. */
  paintToSrc: readonly number[]
  /**
   * Where a document offset lands in the painted text.
   *
   * Offsets outside the block are pulled to its edges.
   */
  toPainted: (sourceOffset: number) => number
  /**
   * Where a painted offset lands in the document.
   *
   * Several source offsets can share one painted offset, because the markers
   * between them are hidden. The last of them is the answer, so a caret at the
   * start of a painted line sits AFTER the marker that made the line: typing at
   * the front of `# Title` writes inside the heading and does not break it.
   */
  toSource: (paintedOffset: number) => number
}

const BOLD = 1
const ITALIC = 2
const STRIKE = 4
const CODE = 8
const LINK = 16
const MARKER = 32
const IMAGE = 64
const HEADLINE = 128

const STYLE_BITS: ReadonlyArray<readonly [number, InlineStyleName]> = [
  [BOLD, 'bold'], [ITALIC, 'italic'], [STRIKE, 'strike'],
  [CODE, 'code'], [LINK, 'link'], [IMAGE, 'image'], [HEADLINE, 'headline'], [MARKER, 'marker'],
]

/** The band label for each raw kind. */
const RAW_LABELS: Partial<Record<BlockKind, string>> = {
  table: 'table',
  html: 'HTML',
  frontmatter: 'front matter',
  footnote: 'footnote',
  'link-def': 'link definition',
  deflist: 'definition list',
  math: 'math',
  unknown: 'markdown',
}

/** The ASCII punctuation a backslash can hold back. */
const PUNCT = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/
const RE_AUTOLINK_URI = /^<([A-Za-z][A-Za-z0-9+.-]{1,31}:[^<>\x00- ]*)>/
const RE_AUTOLINK_MAIL = /^<([^\s<>@]+@[^\s<>@]+\.[A-Za-z]{2,})>/
const RE_BARE_LINK = /^(?:https?:\/\/|www\.)[^\s<]+/
const TRAILING_PUNCT = /[.,:;!?)\]'"]/
const RE_TASK = /^\[([ xX])\](?:[ \t]+|$)/
const RE_HARD_SPACES = / {2,}$/
const RE_ATX_PREFIX = /^([ \t]*)(#{1,6})([ \t]*)/
const RE_ATX_CLOSING = /[ \t]+#+[ \t]*$/

/** The kinds whose text holds inline markdown. The others are code, or raw. */
const INLINE_KINDS: ReadonlySet<BlockKind> = new Set<BlockKind>([
  'heading', 'setext', 'paragraph', 'list', 'quote',
])

/** What the block-level pass found out about one line. */
interface LineMark {
  gutter?: string
  task?: 'checked' | 'unchecked'
  quoteDepth?: number
  indent?: number
  /** The heading level this line carries, when its heading syntax was hidden. */
  heading?: number
}

/**
 * Scan one block into its painted form.
 *
 * @param source The whole document. Only `block`'s own bytes are read.
 * @param block One block from `splitBlocks(source)`.
 * @param options Set `reveal` for the block the caret is in.
 */
export function scanBlock(source: string, block: Block, options: ScanOptions = {}): BlockProjection {
  // Read the document, not `block.text`, so the projection is always over the
  // bytes that are really there.
  const slice = source.slice(block.start, block.end)
  const size = slice.length
  const hidden = new Uint8Array(size)
  const style = new Uint8Array(size)
  const href = new Array<string | undefined>(size)
  const lines = splitLines(slice)
  const marks: LineMark[] = lines.map(() => ({}))
  let level: number | undefined
  let info: string | undefined

  const hide = (from: number, to: number) => { for (let i = from; i < to; i++) hidden[i] = 1 }
  const paint = (from: number, to: number, bits: number) => { for (let i = from; i < to; i++) style[i] |= bits }

  /**
   * Read an ATX heading beginning at `from`, on a line whose text ends at `textEnd`: hide its
   * hashes and paint what they name. Answers the level, or 0 when the line carries no heading.
   *
   * WHY ONE HELPER AND NOT A COPY PER PLACE: a heading is legal markdown inside a quote AND inside
   * a list item, and the two were read by different code — so `> # x` hid its hashes and `- # x`
   * painted them. The writer met a literal `#` in the formatted view or did not, depending on
   * which BUTTON they had pressed on the heading line, which is the one thing the header may not
   * do. There is now one reading of "this line opens with a heading".
   *
   * `RE_ATX_PREFIX` allows no space after the hashes, because a heading BLOCK has already been
   * recognised by the time it is used for one. Here the line decides for itself, so it is held to
   * the rule blocks.ts uses: hashes, then a space or the end of the line. Without it `> #hashtag`
   * would lose its hash and read as a heading.
   */
  const atxOnLine = (from: number, textEnd: number): number => {
    const body = slice.slice(from, textEnd)
    const m = RE_ATX_PREFIX.exec(body)
    if (!m || (m[3].length === 0 && m[0].length !== body.length)) return 0
    const contentStart = from + m[0].length
    hide(from, contentStart)
    const closing = RE_ATX_CLOSING.exec(slice.slice(contentStart, textEnd))
    const end = closing ? contentStart + closing.index : textEnd
    if (closing) hide(end, textEnd)
    paint(contentStart, end, HEADLINE)
    return m[2].length
  }

  switch (block.kind) {
    case 'heading': {
      const line = lines[0]
      if (line) {
        const m = RE_ATX_PREFIX.exec(line.text)
        if (m) {
          level = m[2].length
          // The block's level AND the line's. They differ where it matters: a heading block is one
          // line plus its break, so a caret standing after that break is on a line that carries no
          // heading, and the toolbar must not call it one.
          marks[0].heading = level
          const contentStart = line.start + m[0].length
          hide(line.start, contentStart)
          const rest = slice.slice(contentStart, line.textEnd)
          const closing = RE_ATX_CLOSING.exec(rest)
          if (closing) hide(contentStart + closing.index, line.textEnd)
        }
      }
      break
    }
    case 'setext': {
      const rule = lines[lines.length - 1]
      if (rule && lines.length >= 2) {
        level = rule.text.trimStart().startsWith('=') ? 1 : 2
        // Every line of the block, underline included: a setext heading's text is the whole
        // hard-wrapped paragraph above the rule, and the caret is in the heading on any of them.
        for (let i = 0; i < lines.length; i++) marks[i].heading = level
        // The characters go, the line break stays: the block keeps its height.
        hide(rule.start, rule.textEnd)
      }
      break
    }
    case 'rule': {
      const line = lines[0]
      if (line) hide(line.start, line.textEnd)
      break
    }
    case 'fence': {
      const first = lines[0]
      const open = first ? fenceOpen(first.text) : null
      info = open ? open.info.trim() : undefined
      const lastIndex = lines.length - 1
      const lastFence = lastIndex > 0 ? fenceOpen(lines[lastIndex].text) : null
      const closes = !!(open && lastFence && lastFence.char === open.char &&
        lastFence.length >= open.length && lastFence.info.trim() === '')
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]
        // The fence lines are dimmed, not hidden: the info string carries meaning.
        if (i === 0 || (closes && i === lastIndex)) paint(line.start, line.textEnd, MARKER)
        else paint(line.start, line.textEnd, CODE)
      }
      break
    }
    case 'indented-code': {
      for (const line of lines) paint(line.start, line.textEnd, CODE)
      break
    }
    case 'list': {
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]
        const marker = listItemMarker(line.text)
        if (!marker) continue
        const markerStart = line.start + marker.indent.length
        const markerEnd = markerStart + marker.marker.length + marker.space.length
        // The indent stays, so a nested item still reads as nested. Only the
        // marker goes, because the gutter draws it.
        hide(markerStart, markerEnd)
        marks[i].gutter = marker.marker
        marks[i].indent = marker.indent.length
        const task = RE_TASK.exec(slice.slice(markerEnd, line.textEnd))
        if (task) {
          hide(markerEnd, markerEnd + task[0].length)
          marks[i].task = task[1] === ' ' ? 'unchecked' : 'checked'
          continue
        }
        // A heading inside a list item is ordinary markdown, and it was the one place the hashes
        // were still painted: pressing Bulleted, Numbered or Task list on a heading line left a
        // literal `#` the writer could see, while pressing Quote on the same line did not. Never
        // after a task box — the box is taken from the START of the item's first paragraph, so
        // what follows it is prose and a `#` there is a literal one.
        const itemHeading = atxOnLine(markerEnd, line.textEnd)
        if (itemHeading) marks[i].heading = itemHeading
      }
      break
    }
    case 'quote': {
      let depth = 1
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]
        const prefix = quotePrefix(line.text)
        if (prefix) {
          hide(line.start, line.start + prefix.prefix.length)
          depth = prefix.depth
        }
        marks[i].quoteDepth = depth

        // WHAT THE QUOTE HOLDS. Only the `>` used to be hidden, so a heading, a bullet or a task
        // box written inside a quote was painted as the characters the writer typed — raw markdown,
        // in the editor whose whole promise is that the writer never meets it. A quoted line
        // carries the same block markers a top-level line does, so it is read the same way, with
        // two differences that the shape of this editor forces and markdown does not:
        //
        //   - a quoted heading is NOT painted bigger. Block-level size is safe only because the
        //     kind class goes on BOTH layers; a size set on one line of a multi-line block would
        //     move the painted text and not the textarea over it, and every caret below it would
        //     land between the wrong glyphs. It takes the same faux weight inline bold takes,
        //     measured at 0.00px advance-width delta in all three engines (tools/md-metrics.mjs)
        //     — under the `headline` style and NOT the `bold` one, because the toolbar reads
        //     these names: `> # x` holds no asterisk, so a lit Bold button could not be pressed
        //     off and pressing it inserted a pair.
        //   - the ornaments (bullet, number, checkbox) are absolutely positioned and carry no
        //     advance width, so they are safe anywhere. The gutter they sit in is opened by the
        //     `has-gutter` class the component sets from these marks.
        const rest = line.start + (prefix ? prefix.prefix.length : 0)
        const body = slice.slice(rest, line.textEnd)
        const quotedHeading = atxOnLine(rest, line.textEnd)
        if (quotedHeading) { marks[i].heading = quotedHeading; continue }
        const marker = listItemMarker(body)
        if (!marker) continue
        const markerStart = rest + marker.indent.length
        const markerEnd = markerStart + marker.marker.length + marker.space.length
        hide(markerStart, markerEnd)
        marks[i].gutter = marker.marker
        marks[i].indent = marker.indent.length
        const task = RE_TASK.exec(slice.slice(markerEnd, line.textEnd))
        if (task) {
          hide(markerEnd, markerEnd + task[0].length)
          marks[i].task = task[1] === ' ' ? 'unchecked' : 'checked'
          continue
        }
        // `> - # x`: an item inside a quote reads exactly as an item outside one. Leaving this out
        // would put the literal hash back one level down, which is the same fault in a quieter
        // place.
        const deepHeading = atxOnLine(markerEnd, line.textEnd)
        if (deepHeading) marks[i].heading = deepHeading
      }
      break
    }
    case 'paragraph': {
      for (let i = 0; i < lines.length - 1; i++) {
        const line = lines[i]
        const spaces = RE_HARD_SPACES.exec(line.text)
        if (spaces) { hide(line.start + spaces.index, line.textEnd); continue }
        if (line.text.endsWith('\\')) {
          let run = 0
          for (let p = line.text.length - 1; p >= 0 && line.text[p] === '\\'; p--) run++
          if (run % 2 === 1) hide(line.textEnd - 1, line.textEnd)
        }
      }
      break
    }
    default:
      // blank, and every raw kind: nothing is hidden and nothing is painted.
      break
  }

  // The carriage return of a CRLF pair is hidden whatever the kind: a textarea
  // does not show it, so the painted layer over it must not either.
  const isCarriageReturn = (i: number) => slice[i] === '\r' && slice[i + 1] === '\n'
  for (let i = 0; i + 1 < size; i++) if (isCarriageReturn(i)) hidden[i] = 1

  if (INLINE_KINDS.has(block.kind)) {
    const index: number[] = []
    let logical = ''
    for (let i = 0; i < size; i++) {
      if (hidden[i]) continue
      index.push(i)
      logical += slice[i]
    }
    const found = paintInline(logical)
    for (let p = 0; p < index.length; p++) {
      const at = index[p]
      if (found.hide[p]) hidden[at] = 1
      style[at] |= found.style[p]
      if (found.href[p] !== undefined) href[at] = found.href[p]
    }
  }

  if (options.reveal) {
    for (let i = 0; i < size; i++) {
      if (!hidden[i] || isCarriageReturn(i)) continue
      hidden[i] = 0
      style[i] |= MARKER
    }
  }

  // The maps. `srcToPaint` counts the visible bytes before each offset, so it
  // never goes down and never steps by more than one. `paintToSrc` keeps the
  // LAST source offset of each painted offset, which puts a caret inside the
  // markers that come before the character it sits on.
  const srcToPaint = new Array<number>(size + 1)
  let seen = 0
  for (let i = 0; i < size; i++) {
    srcToPaint[i] = seen
    if (!hidden[i]) seen++
  }
  srcToPaint[size] = seen
  const paintToSrc = new Array<number>(seen + 1)
  for (let i = 0; i <= size; i++) paintToSrc[srcToPaint[i]] = i

  // The painted text and its runs. A run stops after a line break, so every run
  // sits on one line and the component can draw a line at a time.
  let text = ''
  const spans: PaintedSpan[] = []
  let open: { start: number; source: number; bits: number; href?: string } | null = null
  let broke = false
  const close = (at: number) => {
    if (!open) return
    spans.push({
      start: open.start, end: at, source: block.start + open.source,
      styles: styleNames(open.bits), ...(open.href === undefined ? {} : { href: open.href }),
    })
    open = null
  }
  for (let i = 0; i < size; i++) {
    if (hidden[i]) continue
    const bits = style[i]
    const url = href[i]
    if (open && (broke || open.bits !== bits || open.href !== url)) close(text.length)
    if (!open) open = { start: text.length, source: i, bits, href: url }
    text += slice[i]
    broke = slice[i] === '\n'
  }
  close(text.length)

  const painted: PaintedLine[] = lines.map((line, i) => ({
    start: srcToPaint[line.start],
    end: srcToPaint[line.textEnd],
    ...marks[i],
  }))

  return {
    block,
    kind: block.kind,
    raw: isRawBlockKind(block.kind),
    ...(isRawBlockKind(block.kind) ? { label: RAW_LABELS[block.kind] } : {}),
    ...(level === undefined ? {} : { level }),
    ...(info === undefined ? {} : { info }),
    text,
    spans,
    lines: painted,
    srcToPaint,
    paintToSrc,
    toPainted: (offset: number) => srcToPaint[clamp(offset - block.start, 0, size)],
    toSource: (offset: number) => block.start + paintToSrc[clamp(offset, 0, seen)],
  }
}

/**
 * Scan a whole document, one projection for each block.
 *
 * @param source The whole markdown document.
 * @param options `reveal` here shows the markers of every block. The editor
 *   normally scans the block under the caret on its own instead.
 */
export function scanDocument(source: string, options: ScanOptions = {}): BlockProjection[] {
  return splitBlocks(source).map((block) => scanBlock(source, block, options))
}

/** The style names of a bit set, in a stable order. */
function styleNames(bits: number): InlineStyleName[] {
  const out: InlineStyleName[] = []
  for (const [bit, name] of STYLE_BITS) if (bits & bit) out.push(name)
  return out
}

function clamp(value: number, low: number, high: number): number {
  return value < low ? low : value > high ? high : value
}

/** What the inline pass found, one entry for each byte it was given. */
interface InlineMarks {
  hide: Uint8Array
  style: Uint8Array
  href: Array<string | undefined>
}

/**
 * Label the inline syntax of one block's visible text.
 *
 * The scanner is deliberately careful. A construct that is not closed, a
 * reference-link use (`[text][1]`) and a footnote reference (`[^1]`) are all
 * left as plain text. Showing what it did not understand beats guessing.
 *
 * An inline image IS painted, as a named chip — see the `image` style.
 */
function paintInline(text: string): InlineMarks {
  const len = text.length
  const hide = new Uint8Array(len)
  const style = new Uint8Array(len)
  const href = new Array<string | undefined>(len)
  /** Bytes that can no longer open or close emphasis: escaped, code, or a link. */
  const literal = new Uint8Array(len)
  /** Where the walk must jump over a part it has already read, such as a link destination. */
  const jumps = new Map<number, number>()

  const hideRange = (from: number, to: number) => { for (let i = from; i < to; i++) hide[i] = 1 }
  const lock = (from: number, to: number) => { for (let i = from; i < to; i++) literal[i] = 1 }
  const mark = (from: number, to: number, bits: number) => { for (let i = from; i < to; i++) style[i] |= bits }
  /** Paint a run that carries a destination, and remember the destination for each of its bytes. */
  const destination = (from: number, to: number, url: string, bits: number) => {
    mark(from, to, bits)
    const safe = isSafeUrl(url) ? url : '#'
    for (let i = from; i < to; i++) href[i] = safe
  }
  const link = (from: number, to: number, url: string) => destination(from, to, url, LINK)
  const image = (from: number, to: number, url: string) => destination(from, to, url, IMAGE)
  /**
   * Does `[from, to)` hold a line break?
   *
   * Nothing that holds one may ever be hidden. Hiding a line break would make the painted layer
   * shorter than the `<textarea>` laid over it, and every caret below the join would land on the
   * wrong row — the one failure this whole design exists to prevent. A destination in angle
   * brackets and a quoted title can both run over a line end, so both are checked before they are
   * hidden, and a construct that would break the rule is left exactly as it was typed instead.
   */
  const spansBreak = (from: number, to: number) => text.lastIndexOf('\n', to - 1) >= from

  let i = 0
  while (i < len) {
    const jump = jumps.get(i)
    if (jump !== undefined) { i = jump; continue }
    const ch = text[i]

    // A backslash hides itself and holds back the character after it.
    if (ch === '\\' && i + 1 < len && PUNCT.test(text[i + 1])) {
      hide[i] = 1
      literal[i + 1] = 1
      i += 2
      continue
    }

    // A code span: the back ticks go, nothing inside is read again.
    if (ch === '`') {
      let run = 0
      while (i + run < len && text[i + run] === '`') run++
      const closeAt = findCodeClose(text, i + run, run)
      if (closeAt < 0) { lock(i, i + run); i += run; continue }
      hideRange(i, i + run)
      hideRange(closeAt, closeAt + run)
      mark(i + run, closeAt, CODE)
      lock(i, closeAt + run)
      i = closeAt + run
      continue
    }

    if (ch === '<') {
      const uri = RE_AUTOLINK_URI.exec(text.slice(i))
      const mail = uri ? null : RE_AUTOLINK_MAIL.exec(text.slice(i))
      const found = uri ?? mail
      if (found) {
        const end = i + found[0].length
        hide[i] = 1
        hide[end - 1] = 1
        link(i + 1, end - 1, uri ? found[1] : `mailto:${found[1]}`)
        lock(i, end)
        i = end
        continue
      }
      i++
      continue
    }

    // An image is painted as a CHIP: `![`, `](` and `)` are hidden and what is left is the alt
    // text — or the destination, when there is no alt text, so a picture is never invisible in
    // the painted view.
    //
    // It is a chip and not a picture because it cannot be a picture. An inline `<img>` is a
    // replaced element with an advance width of its own, and the transparent `<textarea>` laid
    // over this layer has no such element in it, so a real picture drawn in the text would push
    // every glyph after it out from under the caret. Paint-only decoration is the entire budget
    // this layer has (the contract at the top of styles/mdeditor.css).
    if (ch === '!' && text[i + 1] === '[') {
      const closeAt = matchBracket(text, i + 1)
      const dest = closeAt >= 0 && text[closeAt + 1] === '(' ? readDestination(text, closeAt + 2) : null
      if (dest) {
        const end = dest.end + 1
        if (spansBreak(i, end)) { lock(i, end); i = end; continue }
        const altFrom = i + 2
        const urlFrom = closeAt + 2
        if (closeAt > altFrom) {
          hideRange(i, altFrom)     // `![`
          hideRange(closeAt, end)   // `](destination)`
          image(altFrom, closeAt, dest.url)
        } else if (dest.end > urlFrom) {
          // No alt text, so the destination is the only name the picture has. It is shown as
          // written, title and all: this labels bytes, it never rewrites them.
          hideRange(i, urlFrom)     // `![](`
          hideRange(dest.end, end)  // `)`
          image(urlFrom, dest.end, dest.url)
        }
        // `![]()` carries nothing to show, so it stays exactly as it was typed.
        lock(i, end)
        i = end
        continue
      }
      i++
      continue
    }

    if (ch === '[') {
      // A footnote reference stays as plain text: there is nothing to paint.
      if (text[i + 1] === '^') {
        const closeAt = matchBracket(text, i)
        const end = closeAt >= 0 ? closeAt + 1 : i + 1
        lock(i, end)
        i = end
        continue
      }
      const closeAt = matchBracket(text, i)
      if (closeAt < 0) { i++; continue }
      if (text[closeAt + 1] === '(') {
        const dest = readDestination(text, closeAt + 2)
        // A destination that runs over a line end cannot be hidden without shortening the block.
        if (dest && !spansBreak(closeAt, dest.end + 1)) {
          hide[i] = 1
          hideRange(closeAt, dest.end + 1)
          link(i + 1, closeAt, dest.url)
          // Go on inside the link text, so emphasis in it still paints, then
          // step over the destination.
          jumps.set(closeAt, dest.end + 1)
          i += 1
          continue
        }
      }
      // A reference-link use stays as plain text: the editor does not resolve it.
      if (text[closeAt + 1] === '[') {
        const second = text.indexOf(']', closeAt + 2)
        const end = second >= 0 ? second + 1 : closeAt + 1
        lock(i, end)
        i = end
        continue
      }
      lock(i, closeAt + 1)
      i = closeAt + 1
      continue
    }

    // A bare autolink: nothing to hide, the whole address is the text.
    if ((ch === 'h' || ch === 'w') && (i === 0 || !/[A-Za-z0-9]/.test(text[i - 1]))) {
      const bare = RE_BARE_LINK.exec(text.slice(i))
      if (bare) {
        let end = i + bare[0].length
        while (end > i && TRAILING_PUNCT.test(text[end - 1])) end--
        const address = text.slice(i, end)
        link(i, end, address.startsWith('www.') ? `http://${address}` : address)
        lock(i, end)
        i = end
        continue
      }
    }

    i++
  }

  paintEmphasis(text, hide, style, literal)
  return { hide, style, href }
}

/** One run of `*`, `_` or `~` that may open or close emphasis. */
interface DelimiterRun {
  char: string
  start: number
  len: number
  canOpen: boolean
  canClose: boolean
  /** How many of its characters are still free to match. */
  left: number
}

/**
 * Match the emphasis runs and paint what they hold.
 *
 * A run that never finds its partner keeps every one of its characters as plain
 * text, so a half-typed `**word` reads exactly as it was typed.
 */
function paintEmphasis(text: string, hide: Uint8Array, style: Uint8Array, literal: Uint8Array): void {
  const len = text.length
  const runs: DelimiterRun[] = []
  const blank = (ch: string | undefined) => ch === undefined || /\s/.test(ch)
  const wordy = (ch: string | undefined) => ch !== undefined && /[A-Za-z0-9]/.test(ch)

  for (let i = 0; i < len;) {
    const ch = text[i]
    if ((ch !== '*' && ch !== '_' && ch !== '~') || hide[i] || literal[i]) { i++; continue }
    let end = i
    while (end < len && text[end] === ch && !hide[end] && !literal[end]) end++
    const before = i > 0 ? text[i - 1] : undefined
    const after = end < len ? text[end] : undefined
    let canOpen = !blank(after)
    let canClose = !blank(before)
    if (ch === '_') {
      // `snake_case` must stay as it was typed.
      canOpen = canOpen && !wordy(before)
      canClose = canClose && !wordy(after)
    }
    if (ch === '~' && end - i < 2) { canOpen = false; canClose = false }
    runs.push({ char: ch, start: i, len: end - i, canOpen, canClose, left: end - i })
    i = end
  }

  const stack: DelimiterRun[] = []
  const matches: Array<{ from: number; to: number; bits: number }> = []
  for (const run of runs) {
    if (run.canClose) {
      while (run.left > 0) {
        let at = -1
        for (let s = stack.length - 1; s >= 0; s--) {
          if (stack[s].char === run.char && stack[s].left > 0) { at = s; break }
        }
        if (at < 0) break
        const opener = stack[at]
        const take = run.char === '~' ? 2 : (opener.left >= 2 && run.left >= 2 ? 2 : 1)
        if (opener.left < take || run.left < take) break
        const openTo = opener.start + opener.left
        const closeFrom = run.start + (run.len - run.left)
        for (let p = openTo - take; p < openTo; p++) hide[p] = 1
        for (let p = closeFrom; p < closeFrom + take; p++) hide[p] = 1
        matches.push({
          from: opener.start + opener.len,
          to: run.start,
          bits: take === 2 ? (run.char === '~' ? STRIKE : BOLD) : ITALIC,
        })
        opener.left -= take
        run.left -= take
        // Openers that sit inside this pair can never match now.
        stack.length = at + 1
        if (opener.left === 0) stack.pop()
      }
    }
    if (run.canOpen && run.left > 0) stack.push(run)
  }

  for (const found of matches) {
    for (let p = found.from; p < found.to; p++) style[p] |= found.bits
  }
}

/** Where a run of exactly `run` back ticks closes a code span, or -1. */
function findCodeClose(text: string, from: number, run: number): number {
  let i = from
  while (i < text.length) {
    if (text[i] !== '`') { i++; continue }
    let n = 0
    while (i + n < text.length && text[i + n] === '`') n++
    if (n === run) return i
    i += n
  }
  return -1
}

/** Where the `[` at `open` closes, counting the pairs inside it, or -1. */
function matchBracket(text: string, open: number): number {
  let depth = 0
  for (let i = open; i < text.length; i++) {
    const ch = text[i]
    if (ch === '\\') { i++; continue }
    if (ch === '[') depth++
    else if (ch === ']') { depth--; if (depth === 0) return i }
  }
  return -1
}

/** A link destination and the `)` that closes it. */
interface Destination {
  url: string
  /** The offset of the closing `)`. */
  end: number
}

/** Read `(url "title")` from just after the `(`, or null when it is not one. */
function readDestination(text: string, at: number): Destination | null {
  let i = at
  const space = () => { while (i < text.length && (text[i] === ' ' || text[i] === '\t')) i++ }
  space()
  let url: string
  if (text[i] === '<') {
    const closeAt = text.indexOf('>', i + 1)
    if (closeAt < 0) return null
    url = text.slice(i + 1, closeAt)
    i = closeAt + 1
  } else {
    const from = i
    let depth = 0
    while (i < text.length) {
      const ch = text[i]
      if (ch === '\\' && i + 1 < text.length) { i += 2; continue }
      if (/\s/.test(ch)) break
      if (ch === '(') depth++
      else if (ch === ')') { if (depth === 0) break; depth-- }
      i++
    }
    url = text.slice(from, i)
  }
  space()
  const quote = text[i]
  if (quote === '"' || quote === "'") {
    const closeAt = text.indexOf(quote, i + 1)
    if (closeAt < 0) return null
    i = closeAt + 1
    space()
  }
  if (text[i] !== ')') return null
  return { url, end: i }
}
