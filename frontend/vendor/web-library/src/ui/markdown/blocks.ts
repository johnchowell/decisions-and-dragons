/**
 * The top-level block partition of a markdown document.
 *
 * The editor keeps ONE markdown string. It never rebuilds that string from a
 * tree, so this module only says WHERE each block starts and stops. It never
 * changes a byte. `splitBlocks` returns blocks that touch end to end: the first
 * starts at offset 0, each one starts where the one before it stops, and the
 * last stops at the end of the document. Nothing is left out and nothing is
 * counted twice. `tools/md-projection.mjs` proves this over the fixture corpus.
 *
 * A block is the unit the editor paints, and the unit that gets the caret's
 * `<textarea>`. Only the first line (and sometimes the one after it) decides the
 * kind. This module never reads inline syntax such as `**bold**`; that is
 * `scan.ts`.
 */

/**
 * What kind of thing a top-level block is.
 *
 * The first group is painted: the markers are hidden and the formatting is
 * shown. The second group ({@link isRawBlockKind}) is shown as raw source in a
 * labelled band, byte for byte, because painting it would either hide something
 * that carries meaning or need a guess.
 */
export type BlockKind =
  /** One or more empty lines between two other blocks. */
  | 'blank'
  /** An ATX heading: `# Title` to `###### Title`. */
  | 'heading'
  /** A setext heading: text with `===` or `---` under it. */
  | 'setext'
  /** Ordinary prose, with the writer's own line breaks kept. */
  | 'paragraph'
  /** One or more list items of any bullet, number or task kind. */
  | 'list'
  /** One or more `>` quote lines. */
  | 'quote'
  /** A fenced code block, ``` or ~~~, including the fence lines. */
  | 'fence'
  /** Code held in by a four-space indent. */
  | 'indented-code'
  /** A thematic break: `---`, `***` or `___`. */
  | 'rule'
  /**
   * A GFM pipe table. Raw: its rows are shown as source in a labelled band and
   * edited as text.
   *
   * There is deliberately no table button in the header, and this kind is where
   * the reason lives. A painted table has to line its cells up in columns, and
   * the only properties that can align a column are ones that change advance
   * width — padding, a tab stop, a real table box. The editor lays a
   * transparent `<textarea>` over the painted text and the caret the writer
   * sees belongs to that textarea, so anything that moves a glyph without
   * moving the caret with it puts the caret in the wrong place. A button that
   * wrote `| Column | Column |` and left the writer to repair the pipes by hand
   * would be the header inserting syntax, which is the one thing the header may
   * not do. So a table is a raw-source construct here, like HTML and front
   * matter: honest, byte-exact, and clearly labelled as markdown.
   */
  | 'table'
  /** A block of HTML. Raw. */
  | 'html'
  /** YAML front matter at the top of the document. Raw. */
  | 'frontmatter'
  /** A footnote definition, `[^1]: ...`. Raw. */
  | 'footnote'
  /** A reference-link definition, `[id]: https://...`. Raw. */
  | 'link-def'
  /** A definition list: a term with `: meaning` under it. Raw. */
  | 'deflist'
  /** A display-math block held in by `$$`. Raw. */
  | 'math'
  /** Something the scanner will not guess at, such as a half-typed table. Raw. */
  | 'unknown'

/** One top-level block: its kind and the bytes it holds. */
export interface Block {
  /** What the block is. */
  kind: BlockKind
  /** Offset of the first byte, in the whole document. */
  start: number
  /** Offset one past the last byte, in the whole document. Line breaks included. */
  end: number
  /** `source.slice(start, end)`, kept here so callers do not slice again. */
  text: string
}

/** One source line, with its line break kept apart from its text. */
export interface SourceLine {
  /** Offset of the first byte of the line. */
  start: number
  /** Offset one past the last byte of the text, before `\r` or `\n`. */
  textEnd: number
  /** Offset of the first byte of the next line. */
  end: number
  /** The text of the line, with no line break. */
  text: string
}

/** What a fence line opens. */
export interface FenceInfo {
  /** The fence character: a back tick or a tilde. */
  char: string
  /** How many fence characters the line has. A closing fence needs as many. */
  length: number
  /** The info string after the fence, as typed. It can name a language. */
  info: string
}

/** The bullet or number that starts a list item. */
export interface ListMarker {
  /** The spaces or tabs before the marker. Their width gives the nesting. */
  indent: string
  /** The marker itself: `-`, `*`, `+`, `1.` or `1)`. */
  marker: string
  /** The spaces or tabs between the marker and the text. Can be empty. */
  space: string
  /** True for `1.` and `1)`, false for a bullet. */
  ordered: boolean
}

/** The `>` run that starts a quote line. */
export interface QuotePrefix {
  /** The whole prefix, indent included, as it must be hidden. */
  prefix: string
  /** How deep the quote is: one `>` is 1, `>>` is 2. */
  depth: number
}

const RE_BLANK = /^[ \t]*$/
const RE_ATX = /^ {0,3}#{1,6}(?:[ \t]|$)/
const RE_RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/
const RE_QUOTE = /^([ \t]*)((?:>[ \t]?)+)/
const RE_BULLET = /^( {0,3})([-*+])([ \t]*)/
const RE_ORDERED = /^( {0,3})(\d{1,9}[.)])([ \t]*)/
const RE_SETEXT = /^ {0,3}(?:=+|-+)[ \t]*$/
/** A comment, a declaration, or one of the four tags that hold everything to their close. */
const RE_HTML_STRONG = /^ {0,3}<(?:!|\?|\/?(?:script|pre|style|textarea)(?=[\s/>]|$))/i
/** The name of the tag a line opens with, when it opens with one. */
const RE_HTML_TAG = /^ {0,3}<\/?([A-Za-z][A-Za-z0-9-]*)(?=[\s/>]|$)/
/** One complete tag with nothing else on the line. */
const RE_HTML_LONE_TAG = /^ {0,3}<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>[ \t]*$/
/** Tag names markdown itself knows as block level. */
const HTML_BLOCK_TAGS: ReadonlySet<string> = new Set([
  'address', 'article', 'aside', 'base', 'basefont', 'blockquote', 'body', 'caption', 'center',
  'col', 'colgroup', 'dd', 'details', 'dialog', 'dir', 'div', 'dl', 'dt', 'fieldset', 'figcaption',
  'figure', 'footer', 'form', 'frame', 'frameset', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'head',
  'header', 'hr', 'html', 'iframe', 'legend', 'li', 'link', 'main', 'menu', 'menuitem', 'nav',
  'noframes', 'ol', 'optgroup', 'option', 'p', 'param', 'search', 'section', 'summary', 'table',
  'tbody', 'td', 'tfoot', 'th', 'thead', 'title', 'tr', 'track', 'ul',
])
const RE_FOOTNOTE = /^ {0,3}\[\^[^\]\s]+\]:/
const RE_LINK_DEF = /^ {0,3}\[[^^\]][^\]]*\]:/
const RE_DEF_ITEM = /^ {0,3}[:~][ \t]+\S/
const RE_MATH = /^ {0,3}\$\$/
const RE_TABLE_DELIM = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/
const RE_PIPE_ROW = /^ {0,3}\|/
const RE_FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/
const RE_FRONT_OPEN = /^---[ \t]*$/
const RE_FRONT_CLOSE = /^(?:---|\.\.\.)[ \t]*$/
const HTML_HOLD_TAGS: ReadonlySet<string> = new Set(['script', 'pre', 'style', 'textarea'])

const RAW_KINDS: ReadonlySet<BlockKind> = new Set<BlockKind>([
  'table', 'html', 'frontmatter', 'footnote', 'link-def', 'deflist', 'math', 'unknown',
])

/**
 * Is this kind shown as raw source in a labelled band?
 *
 * These are the kinds where a painted view would either drop something that
 * carries meaning or need a guess. The writer meets markdown here, and only
 * here.
 */
export function isRawBlockKind(kind: BlockKind): boolean {
  return RAW_KINDS.has(kind)
}

/**
 * Cut a document into lines, keeping the line breaks where they are.
 *
 * A `\r\n` pair counts as one break: `textEnd` stops before the `\r` and `end`
 * is past the `\n`. The lines touch end to end and cover the whole document, so
 * an empty document gives an empty list.
 *
 * @param source The document, or one block of it.
 */
export function splitLines(source: string): SourceLine[] {
  const out: SourceLine[] = []
  let start = 0
  for (let i = 0; i < source.length; i++) {
    if (source[i] !== '\n') continue
    const textEnd = i > start && source[i - 1] === '\r' ? i - 1 : i
    out.push({ start, textEnd, end: i + 1, text: source.slice(start, textEnd) })
    start = i + 1
  }
  if (start < source.length) {
    out.push({ start, textEnd: source.length, end: source.length, text: source.slice(start) })
  }
  return out
}

/**
 * How wide the indent of a line is, in columns.
 *
 * A tab moves to the next multiple of four, as markdown asks. Four columns or
 * more makes indented code.
 *
 * @param text One line, with no line break.
 */
export function indentWidth(text: string): number {
  let width = 0
  for (const ch of text) {
    if (ch === ' ') width += 1
    else if (ch === '\t') width += 4 - (width % 4)
    else break
  }
  return width
}

/**
 * Read a line as a code fence, or null when it is not one.
 *
 * A back-tick fence whose info string holds another back tick is not a fence;
 * it is a code span in prose.
 *
 * @param line One line, with no line break.
 */
export function fenceOpen(line: string): FenceInfo | null {
  const m = RE_FENCE.exec(line)
  if (!m) return null
  if (m[1][0] === '`' && m[2].includes('`')) return null
  return { char: m[1][0], length: m[1].length, info: m[2] }
}

/**
 * Read a line as a list item, or null when it does not start one.
 *
 * A thematic break wins over a bullet, so test {@link blockKindOf} first when
 * the caller must tell `- - -` from a list.
 *
 * @param line One line, with no line break.
 */
export function listItemMarker(line: string): ListMarker | null {
  const bullet = RE_BULLET.exec(line)
  if (bullet && (bullet[3].length > 0 || bullet[0].length === line.length)) {
    return { indent: bullet[1], marker: bullet[2], space: bullet[3], ordered: false }
  }
  const ordered = RE_ORDERED.exec(line)
  if (ordered && (ordered[3].length > 0 || ordered[0].length === line.length)) {
    return { indent: ordered[1], marker: ordered[2], space: ordered[3], ordered: true }
  }
  return null
}

/**
 * Read the `>` prefix of a quote line, or null when there is none.
 *
 * @param line One line, with no line break.
 */
export function quotePrefix(line: string): QuotePrefix | null {
  const m = RE_QUOTE.exec(line)
  if (!m || indentWidth(m[1]) >= 4) return null
  let depth = 0
  for (const ch of m[2]) if (ch === '>') depth++
  return { prefix: m[0], depth }
}

/**
 * How strongly a line opens a block of HTML.
 *
 * 2 means always: a comment, a declaration, `<script>` and its three fellows,
 * or a tag markdown knows as block level. 1 means only where a block can start,
 * because the line is one lone tag and nothing else. 0 means it is prose.
 *
 * The middle case is what keeps a hard-wrapped sentence together when its last
 * line begins with an autolink such as `<https://example.com>`, or with a
 * `<span>`: neither may break a paragraph in two.
 */
function htmlBlockStrength(line: string): 0 | 1 | 2 {
  if (RE_HTML_STRONG.test(line)) return 2
  const tag = RE_HTML_TAG.exec(line)
  if (tag && HTML_BLOCK_TAGS.has(tag[1].toLowerCase())) return 2
  if (tag && RE_HTML_LONE_TAG.test(line)) return 1
  return 0
}

/** Does this line plus the one after it start a GFM pipe table? */
function tableStart(line: string, next: string | undefined): boolean {
  if (next === undefined) return false
  return line.includes('|') && next.includes('|') && RE_TABLE_DELIM.test(next)
}

/**
 * What kind of block a line starts, read from that line alone.
 *
 * This never reads inline syntax. Two kinds need the line after the first one,
 * because markdown puts their mark there: a setext heading (`===` under the
 * text) and a pipe table (the `---|---` row). Give `next` for those; leave it
 * out and the line reads as a paragraph.
 *
 * Front matter is not reported here, because it is front matter only at the top
 * of the document. {@link splitBlocks} handles it.
 *
 * An indent of four columns or more reads as `indented-code`. Whether that is
 * really code or a lazy line of the paragraph above it is the caller's call;
 * {@link splitBlocks} keeps it in the paragraph.
 *
 * @param line The first line of the block, with no line break.
 * @param next The line after it, with no line break, when there is one.
 */
export function blockKindOf(line: string, next?: string): BlockKind {
  if (RE_BLANK.test(line)) return 'blank'
  if (indentWidth(line) >= 4) return 'indented-code'
  if (fenceOpen(line)) return 'fence'
  if (RE_MATH.test(line)) return 'math'
  if (RE_ATX.test(line)) return 'heading'
  if (RE_RULE.test(line)) return 'rule'
  if (quotePrefix(line)) return 'quote'
  if (listItemMarker(line)) return 'list'
  if (RE_FOOTNOTE.test(line)) return 'footnote'
  if (RE_LINK_DEF.test(line)) return 'link-def'
  if (htmlBlockStrength(line) > 0) return 'html'
  if (RE_DEF_ITEM.test(line)) return 'deflist'
  if (tableStart(line, next)) return 'table'
  if (next !== undefined && RE_SETEXT.test(next)) return 'setext'
  if (next !== undefined && RE_DEF_ITEM.test(next)) return 'deflist'
  // A row of pipes with no delimiter row under it is a table the writer has not
  // finished. Showing the source beats painting a paragraph full of pipes.
  if (RE_PIPE_ROW.test(line)) return 'unknown'
  return 'paragraph'
}

/**
 * Kinds that stop a paragraph when they turn up on the next line.
 *
 * `html` is not here: how strongly the line opens HTML decides that, in
 * {@link paragraphEnd}.
 */
const INTERRUPTING: ReadonlySet<BlockKind> = new Set<BlockKind>([
  'fence', 'heading', 'rule', 'quote', 'list', 'table', 'math', 'unknown',
])

/**
 * Cut a document into top-level blocks.
 *
 * The blocks touch end to end and cover every byte, line breaks included. An
 * empty document gives one empty paragraph block, so the editor always has a
 * block to put the caret in.
 *
 * Grouping rules:
 * - a fence stays one block, blank lines inside it included;
 * - list items that follow one another are one block, and a blank line between
 *   two items of the same list stays inside it (a loose list);
 * - quote lines that follow one another are one block, with lazy continuation
 *   lines;
 * - the rows of a pipe table are one block.
 *
 * @param source The whole markdown document.
 */
export function splitBlocks(source: string): Block[] {
  if (source.length === 0) return [{ kind: 'paragraph', start: 0, end: 0, text: '' }]

  const lines = splitLines(source)
  const count = lines.length
  const out: Block[] = []
  const textAt = (i: number) => lines[i].text
  const nextText = (i: number) => (i + 1 < count ? lines[i + 1].text : undefined)
  const isBlank = (i: number) => RE_BLANK.test(lines[i].text)
  const kindAt = (i: number) => blockKindOf(textAt(i), nextText(i))
  const push = (kind: BlockKind, from: number, to: number) => {
    const start = lines[from].start
    const end = lines[to].end
    out.push({ kind, start, end, text: source.slice(start, end) })
  }

  let i = 0

  // Front matter is front matter only at the very top, and only when it closes.
  if (RE_FRONT_OPEN.test(textAt(0))) {
    let close = -1
    for (let k = 1; k < count; k++) {
      if (RE_FRONT_CLOSE.test(textAt(k))) { close = k; break }
    }
    if (close > 0) { push('frontmatter', 0, close); i = close + 1 }
  }

  while (i < count) {
    let kind = kindAt(i)
    let last = i
    switch (kind) {
      case 'blank':
        while (last + 1 < count && isBlank(last + 1)) last++
        break
      case 'fence':
        last = fenceEnd(lines, i)
        break
      case 'math':
        last = mathEnd(lines, i)
        break
      case 'heading':
      case 'rule':
        break
      case 'setext':
        last = i + 1
        break
      case 'list':
        last = listEnd(lines, i)
        break
      case 'quote':
        last = quoteEnd(lines, i)
        break
      case 'table':
        last = tableEnd(lines, i)
        break
      case 'html':
        last = htmlEnd(lines, i)
        break
      case 'indented-code':
        last = indentedCodeEnd(lines, i)
        break
      case 'footnote':
      case 'link-def':
        last = definitionEnd(lines, i, kind === 'footnote')
        break
      case 'deflist':
        last = defListEnd(lines, i)
        break
      case 'unknown':
        while (last + 1 < count && !isBlank(last + 1)) last++
        break
      default: {
        const run = paragraphEnd(lines, i)
        last = run.last
        kind = run.kind
      }
    }
    push(kind, i, last)
    i = last + 1
  }
  return out
}

/** The last line of a fenced block: the closing fence, or the end of the document. */
function fenceEnd(lines: readonly SourceLine[], start: number): number {
  const open = fenceOpen(lines[start].text)
  if (!open) return start
  for (let k = start + 1; k < lines.length; k++) {
    const close = fenceOpen(lines[k].text)
    if (close && close.char === open.char && close.length >= open.length && close.info.trim() === '') {
      return k
    }
  }
  return lines.length - 1
}

/** The last line of a `$$` math block. */
function mathEnd(lines: readonly SourceLine[], start: number): number {
  // `$$ ... $$` on one line closes itself.
  if (lines[start].text.trimEnd().length > 2 && lines[start].text.trimEnd().endsWith('$$')) return start
  for (let k = start + 1; k < lines.length; k++) {
    if (lines[k].text.includes('$$')) return k
  }
  return lines.length - 1
}

/**
 * The last line of a run of list items, loose blank lines included.
 *
 * Only items of the same kind group: a bullet list and the numbered list under
 * it are two lists, and so are a `-` list and a `*` list, exactly as markdown
 * reads them.
 */
function listEnd(lines: readonly SourceLine[], start: number): number {
  const count = lines.length
  const first = listItemMarker(lines[start].text)
  const family = first ? (first.ordered ? '#' : first.marker) : ''
  const sameList = (text: string) => {
    const marker = listItemMarker(text)
    return marker !== null && (marker.ordered ? '#' : marker.marker) === family
  }
  let last = start
  let k = start + 1
  while (k < count) {
    const text = lines[k].text
    if (RE_BLANK.test(text)) {
      let end = k
      while (end + 1 < count && RE_BLANK.test(lines[end + 1].text)) end++
      const after = end + 1
      // The blank lines belong to the list only when the same list goes on.
      if (after < count && (sameList(lines[after].text) || indentWidth(lines[after].text) >= 2)) {
        last = end
        k = after
        continue
      }
      break
    }
    if (sameList(text) || indentWidth(text) >= 2) { last = k; k++; continue }
    // A plain line under an item goes on with that item (a lazy line).
    if (blockKindOf(text, k + 1 < count ? lines[k + 1].text : undefined) === 'paragraph') {
      last = k
      k++
      continue
    }
    break
  }
  return last
}

/** The last line of a run of quote lines, lazy continuation lines included. */
function quoteEnd(lines: readonly SourceLine[], start: number): number {
  const count = lines.length
  let last = start
  for (let k = start + 1; k < count; k++) {
    const text = lines[k].text
    if (RE_BLANK.test(text)) break
    if (quotePrefix(text)) { last = k; continue }
    if (blockKindOf(text, k + 1 < count ? lines[k + 1].text : undefined) === 'paragraph') { last = k; continue }
    break
  }
  return last
}

/** The last row of a pipe table. */
function tableEnd(lines: readonly SourceLine[], start: number): number {
  let last = start + 1
  for (let k = start + 2; k < lines.length; k++) {
    const text = lines[k].text
    if (RE_BLANK.test(text) || !text.includes('|')) break
    last = k
  }
  return last
}

/** The last line of an HTML block. */
function htmlEnd(lines: readonly SourceLine[], start: number): number {
  const first = lines[start].text
  const comment = /^ {0,3}<!--/.test(first)
  const tag = /^ {0,3}<\/?([A-Za-z][A-Za-z0-9-]*)/.exec(first)?.[1]?.toLowerCase()
  if (comment) {
    if (first.includes('-->')) return start
    for (let k = start + 1; k < lines.length; k++) if (lines[k].text.includes('-->')) return k
    return lines.length - 1
  }
  if (tag && HTML_HOLD_TAGS.has(tag)) {
    // These four hold everything until their closing tag, blank lines included.
    const close = `</${tag}>`
    for (let k = start; k < lines.length; k++) {
      if (lines[k].text.toLowerCase().includes(close)) return k
    }
    return lines.length - 1
  }
  let last = start
  for (let k = start + 1; k < lines.length; k++) {
    if (RE_BLANK.test(lines[k].text)) break
    last = k
  }
  return last
}

/** The last line of an indented code block. */
function indentedCodeEnd(lines: readonly SourceLine[], start: number): number {
  const count = lines.length
  let last = start
  let k = start + 1
  while (k < count) {
    if (RE_BLANK.test(lines[k].text)) {
      let end = k
      while (end + 1 < count && RE_BLANK.test(lines[end + 1].text)) end++
      const after = end + 1
      if (after < count && indentWidth(lines[after].text) >= 4) { last = end; k = after; continue }
      break
    }
    if (indentWidth(lines[k].text) >= 4) { last = k; k++; continue }
    break
  }
  return last
}

/** The last line of a footnote or reference-link definition. */
function definitionEnd(lines: readonly SourceLine[], start: number, footnote: boolean): number {
  const count = lines.length
  let last = start
  let k = start + 1
  while (k < count) {
    const text = lines[k].text
    if (RE_BLANK.test(text)) {
      if (!footnote) break
      let end = k
      while (end + 1 < count && RE_BLANK.test(lines[end + 1].text)) end++
      const after = end + 1
      if (after < count && indentWidth(lines[after].text) >= 4) { last = end; k = after; continue }
      break
    }
    if (indentWidth(text) >= 1) { last = k; k++; continue }
    break
  }
  return last
}

/** The last line of a definition list. */
function defListEnd(lines: readonly SourceLine[], start: number): number {
  const count = lines.length
  let last = start
  let k = start + 1
  while (k < count) {
    if (RE_BLANK.test(lines[k].text)) {
      let end = k
      while (end + 1 < count && RE_BLANK.test(lines[end + 1].text)) end++
      const after = end + 1
      if (after < count && RE_DEF_ITEM.test(lines[after].text)) { last = end; k = after; continue }
      break
    }
    last = k
    k++
  }
  return last
}

/**
 * The last line of a paragraph, and what the paragraph turned out to be: an
 * `===` or `---` line under it makes a setext heading, and a `: meaning` line
 * under it makes a definition list.
 */
function paragraphEnd(lines: readonly SourceLine[], start: number): { last: number; kind: BlockKind } {
  const count = lines.length
  let last = start
  while (last + 1 < count) {
    const text = lines[last + 1].text
    if (RE_BLANK.test(text)) break
    if (RE_SETEXT.test(text)) return { last: last + 1, kind: 'setext' }
    if (RE_DEF_ITEM.test(text)) return { last: defListEnd(lines, last + 1), kind: 'deflist' }
    const kind = blockKindOf(text, last + 2 < count ? lines[last + 2].text : undefined)
    if (kind === 'html' ? htmlBlockStrength(text) === 2 : INTERRUPTING.has(kind)) break
    last++
  }
  return { last, kind: 'paragraph' }
}

/* ------------------------------------------------------- what a command may not write on */

/**
 * How many containers deep {@link protectedSpans} looks for code. A quote holding a
 * list holding a fence is three, and nothing a writer types in a session note goes
 * deeper than that; the limit is here so a container that somehow unwrapped to itself
 * could not loop.
 */
const MAX_CONTAINER_DEPTH = 6

/** How wide the first `upto` characters of a line are, in columns. Tabs move to the next stop of four. */
function columnsOf(text: string, upto: number): number {
  let width = 0
  for (let i = 0; i < upto && i < text.length; i++) {
    if (text[i] === '\t') width += 4 - (width % 4)
    else width += 1
  }
  return width
}

/**
 * Every span of a document that a command working by whole LINES must copy through byte
 * for byte.
 *
 * {@link splitBlocks} answers what a block is at the TOP level, and a command that asked
 * it about the caret's own block could not see two things at once: a band the selection
 * merely reached over (Ctrl+A, where the caret's block says "paragraph" while the
 * selection also covers front matter, a pipe table and a fence), and code nested one
 * level down — the ``` block inside a list item, which is the commonest shape there is in
 * a session note. Both were being rewritten line by line. Asking this instead, per LINE,
 * closes both at once.
 *
 * Two different reasons put a span in this list:
 *
 * - at the top level, every kind shown in a raw band ({@link isRawBlockKind}) plus `fence`
 *   and `indented-code`. A raw band is shown as source precisely because nothing may
 *   rewrite it, and a marker written into code is not a marker — it is a character the
 *   writer has to delete again from their own sample.
 * - inside a `list` or a `quote`, only `fence` and `indented-code`. The container itself
 *   is painted, and so is its prose, so a command is welcome on those lines; the code
 *   held inside it is not code any less for being indented under a bullet.
 *
 * The spans are sorted by `start` and never overlap. `text` is the OUTER bytes, so a
 * nested fence carries the list indent that holds it.
 *
 * @param source The whole markdown document.
 */
export function protectedSpans(source: string): Block[] {
  const out: Block[] = []
  collect(source, (offset) => offset, 0, source, out)
  out.sort((a, b) => a.start - b.start)
  return out
}

/**
 * Where an offset of an unwrapped container sits in the whole document.
 *
 * `atEnd` is not a detail: an offset that falls on a line boundary is the END of one line and
 * the START of the next, and those are two different places once the marker has been taken off.
 * A block's end read as a start mapped past the next line's list marker, and the span then
 * covered a marker the command was entitled to rewrite.
 */
type ToOuter = (offset: number, atEnd?: boolean) => number

/**
 * Walk one level of the partition, then walk into each container.
 *
 * @param text The document at this level: the whole source, or one container unwrapped.
 * @param toOuter Where an offset of `text` sits in the whole document.
 * @param depth How many containers were opened to get here. 0 is the document itself.
 * @param source The whole document, for the spans' own text.
 * @param out Collects the spans.
 */
function collect(text: string, toOuter: ToOuter, depth: number, source: string, out: Block[]): void {
  for (const block of splitBlocks(text)) {
    const code = block.kind === 'fence' || block.kind === 'indented-code'
    if (code || (depth === 0 && isRawBlockKind(block.kind))) {
      const start = toOuter(block.start)
      const end = toOuter(block.end, true)
      out.push({ kind: block.kind, start, end, text: source.slice(start, end) })
      continue
    }
    if (depth >= MAX_CONTAINER_DEPTH) continue
    if (block.kind !== 'list' && block.kind !== 'quote') continue
    const inner = unwrapContainer(block)
    if (inner !== null) {
      collect(inner.text, (offset, atEnd) => toOuter(inner.toOuter(offset, atEnd), atEnd), depth + 1, source, out)
    }
  }
}

/**
 * Take the `>` levels off a quote, or the marker and the item indent off a list, so what is
 * INSIDE the container can be read by the same partition that read the document.
 *
 * A list is unwrapped per item: the marker line loses its marker, and the lines under it lose
 * the item's own content indent and not one column more — which is what leaves four spaces of
 * indented code still reading as indented code. A line indented as far as the item's content or
 * further keeps whatever it has, so a nested item comes back as a list in the inner document and
 * is unwrapped again one level down.
 *
 * @returns The inner document and where each of its offsets sits in `source`, or `null` when
 *   nothing was taken off — recursing on that would read the same blocks again for ever.
 */
function unwrapContainer(block: Block): { text: string; toOuter: ToOuter } | null {
  const quote = block.kind === 'quote'
  const lines = splitLines(block.text)
  if (lines.length === 0) return null
  const parts: string[] = []
  const innerStart: number[] = []
  const outerStart: number[] = []
  let at = 0
  let contentCol = -1
  let cutAny = false
  for (const line of lines) {
    let cut = 0
    if (quote) {
      const q = quotePrefix(line.text)
      cut = q ? q.prefix.length : 0
    } else {
      const marker = listItemMarker(line.text)
      if (marker && (contentCol < 0 || indentWidth(marker.indent) < contentCol)) {
        cut = marker.indent.length + marker.marker.length + marker.space.length
        contentCol = columnsOf(line.text, cut)
      } else if (contentCol > 0) {
        let width = 0
        while (cut < line.text.length && width < contentCol) {
          const ch = line.text[cut]
          if (ch === ' ') width += 1
          else if (ch === '\t') width += 4 - (width % 4)
          else break
          cut++
        }
      }
    }
    if (cut > line.text.length) cut = line.text.length
    if (cut > 0) cutAny = true
    innerStart.push(at)
    outerStart.push(block.start + line.start + cut)
    // The line break goes into the inner document as it is, so an inner offset and its outer
    // offset are always the same distance apart inside one line.
    const body = block.text.slice(line.start + cut, line.end)
    parts.push(body)
    at += body.length
  }
  if (!cutAny) return null
  return {
    text: parts.join(''),
    toOuter: (offset, atEnd) => {
      let i = innerStart.length - 1
      while (i > 0 && (atEnd ? offset <= innerStart[i] : offset < innerStart[i])) i--
      return outerStart[i] + (offset - innerStart[i])
    },
  }
}

/**
 * Which block holds a document offset.
 *
 * An offset that sits on a boundary belongs to the block that starts there, so
 * a caret at the end of a line is in the block that line belongs to, and a
 * caret past the line break is in the next one. Offsets outside the document
 * are pulled to the first or last block.
 *
 * @param blocks The partition from {@link splitBlocks}.
 * @param offset An offset in the whole document.
 * @returns The index in `blocks`. Never -1: the partition covers everything.
 */
export function blockAt(blocks: readonly Block[], offset: number): number {
  if (blocks.length === 0) return -1
  if (offset <= blocks[0].start) return 0
  let low = 0
  let high = blocks.length - 1
  while (low < high) {
    const mid = (low + high + 1) >> 1
    if (blocks[mid].start <= offset) low = mid
    else high = mid - 1
  }
  return low
}
