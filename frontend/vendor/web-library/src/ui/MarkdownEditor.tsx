import {
  Fragment, forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo,
  useRef, useState,
} from 'react'
import type {
  ClipboardEvent as ReactClipboardEvent, KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent, ReactNode, Ref,
} from 'react'
import { CodeEditor } from './CodeEditor'
import type { Highlighter } from './codeLanguage'
import { DEFAULT_MARKDOWN_TOOLS, MarkdownToolbar, markdownToolDisabled } from './MarkdownToolbar'
import type { MarkdownMarks, MarkdownToolId } from './MarkdownToolbar'
import { blockAt, splitBlocks, type Block, type BlockKind } from './markdown/blocks'
import {
  scanBlock, type BlockProjection, type InlineStyleName, type PaintedLine, type PaintedSpan,
} from './markdown/scan'
import {
  applyLink, continueList, heading, insertHorizontalRule, insertImage, outOfCrlf, removeLink,
  toggleBold, toggleBulletList, toggleCodeFence, toggleInlineCode, toggleItalic, toggleOrderedList,
  toggleQuote, toggleStrikethrough, toggleTaskChecked, toggleTaskItem,
  type HeadingLevel, type MarkdownCommand, type MarkdownEdit,
} from './markdown/commands'
import {
  canRedo, canUndo, createHistory, endCompose, record, redo as redoHistory, undo as undoHistory,
  type HistoryChangeKind, type MarkdownHistory,
} from './markdown/history'

/** Which view the writer is looking at. */
export type MarkdownEditorMode = 'rich' | 'source'

/** A selection in the document, in UTF-16 offsets — what a textarea reports. */
export interface MarkdownSelection {
  /** Offset of the first selected byte. */
  start: number
  /** Offset one past the last; equal to {@link MarkdownSelection.start} for a caret. */
  end: number
}

/** What the editor tells an app after every caret move and every edit, for a header it draws itself. */
export interface MarkdownEditorState {
  /** What is live at the caret. */
  marks: MarkdownMarks
  /** The view the writer is in. */
  mode: MarkdownEditorMode
  /** Whether undo would do anything. */
  canUndo: boolean
  /** Whether redo would do anything. */
  canRedo: boolean
  /** The selection, in document offsets. */
  selection: MarkdownSelection
}

/**
 * The words the picture dialog shows, for translation.
 *
 * The dialog exists because a picture cannot be written by a button alone: it needs a name, an
 * address, or both. See {@link pictureEdit}.
 */
export interface MarkdownPictureLabels {
  /** The dialog's own accessible name. Default `'Picture'`. */
  title?: string
  /** The field that becomes the alt text. Default `'Name'`. */
  name?: string
  /** The field that becomes the destination. Default `'Address'`. */
  address?: string
  /** The button that writes the picture. Default `'Insert'`. */
  insert?: string
  /** The button that closes the dialog without writing. Default `'Cancel'`. */
  cancel?: string
}

/**
 * The words the link dialog shows, for translation.
 *
 * The dialog exists for the same reason the picture's does: a link cannot be written by a button
 * alone, because it needs an address and the document is no place to type one — `[text]()` is four
 * characters of syntax, and in an app that hides its markers they are four characters nobody can
 * see. See {@link linkEdit}.
 */
export interface MarkdownLinkLabels {
  /** The dialog's own accessible name. Default `'Link'`. */
  title?: string
  /** The field that becomes the words the link points from. Default `'Text'`. */
  text?: string
  /** The field that becomes the destination. Default `'Address'`. */
  address?: string
  /** The button that writes the link. Default `'Insert'`. */
  insert?: string
  /** The button that closes the dialog without writing. Default `'Cancel'`. */
  cancel?: string
}

/** The handle an app gets from `ref`, so its own toolbar can drive the editor. */
export interface MarkdownEditorHandle {
  /**
   * Run a toolbar control by id, exactly as pressing the built-in button does.
   *
   * `'image'` and `'link'` open a dialog rather than writing markdown straight away — both need an
   * address, and there is nowhere in the document to type one. (`'link'` with the caret already
   * inside a link unlinks it instead, which is what the lit button says it will do.)
   */
  run: (id: MarkdownToolId) => void
  /** Put the caret back in the document. */
  focus: () => void
  /** The selection, in document offsets. */
  getSelection: () => MarkdownSelection
  /** Move the caret, in document offsets. The block holding it becomes the live one. */
  setSelection: (start: number, end?: number) => void
}

/** Props for {@link MarkdownEditor}. */
export interface MarkdownEditorProps {
  /** The whole document, as markdown. Controlled: this string is the only state there is. */
  value: string
  /** Receives the document after every edit, keystroke by keystroke. */
  onChange: (markdown: string) => void
  /** Which view to show. Leave unset to let the editor own it (see `defaultMode`). */
  mode?: MarkdownEditorMode
  /** The view to start in when `mode` is not controlled. Default `'rich'`. */
  defaultMode?: MarkdownEditorMode
  /** Called when the writer presses the markdown switch. */
  onModeChange?: (mode: MarkdownEditorMode) => void
  /** Header controls, in order. `false` draws no header — pair with {@link MarkdownToolbar} and `ref`. */
  toolbar?: MarkdownToolId[] | false
  /** Called after every caret move and edit, so an app's own header can follow the caret. */
  onStateChange?: (state: MarkdownEditorState) => void
  /** Text shown while the document is empty. */
  placeholder?: string
  /** Show the document but refuse edits. */
  readOnly?: boolean
  /** Put the caret in the document on mount. */
  autoFocus?: boolean
  /** Browser spellcheck. Default true — keeping it is half the reason the editing is done in a textarea. */
  spellCheck?: boolean
  /** Accessible name of the editing area. Default `'Document'`. */
  label?: string
  /** Accessible names for the header controls, keyed by id, for translation. */
  labels?: Partial<Record<MarkdownToolId, string>>
  /** Accessible name for a task item's checkbox. Default `'Toggle task'`. */
  taskLabel?: string
  /** Words for the picture dialog, for translation. */
  pictureLabels?: MarkdownPictureLabels
  /** Words for the link dialog, for translation. */
  linkLabels?: MarkdownLinkLabels
  /**
   * How to paint inline bold. `'auto'` (default) measures the font in use and takes real
   * `font-weight` only where it does not change the advance width; `'faux'` always paints a
   * weight that cannot move the caret; `'real'` forces true bold and accepts the reflow.
   */
  bold?: 'auto' | 'faux' | 'real'
  /** Colours the markdown in the source view (see {@link Highlighter}; load styles/highlight.css). */
  sourceHighlight?: Highlighter
  /** Called when the editing area takes or loses focus. */
  onFocusChange?: (focused: boolean) => void
  /**
   * Called when the painted layer and the textarea stop agreeing about a block's height, and again
   * with `false` when they agree again. The editor also shows the writer, rather than carrying on
   * with a caret that lands in the wrong place — see the component note.
   */
  onDegraded?: (degraded: boolean) => void
  /** Extra classes for the root element. */
  className?: string
}

/* ------------------------------------------------------------------ the painted layer */

/** The class each painted run wears. `marker` is markdown the writer is being shown on purpose. */
const RUN_CLASS: Record<InlineStyleName, string> = {
  bold: 'lib-mde__strong',
  italic: 'lib-mde__em',
  strike: 'lib-mde__strike',
  code: 'lib-mde__code',
  link: 'lib-mde__link',
  image: 'lib-mde__image',
  headline: 'lib-mde__headline',
  marker: 'lib-mde__mark',
}

/** Painted-run classes, plus `is-real` when the probe said true weight cannot move the caret. */
function runClass(styles: readonly InlineStyleName[], realBold: boolean): string {
  const out = styles.map(s => RUN_CLASS[s])
  // Both of these are drawn with weight, so both are faux until the probe says real weight leaves
  // the advance width alone. A heading inside a quote or a list item is the `headline` one.
  if (realBold && (styles.includes('bold') || styles.includes('headline'))) out.push('is-real')
  return out.join(' ')
}

/** How a block is drawn: its kind, plus the heading level, plus whether it is a raw band. */
function blockClass(p: BlockProjection, live: boolean, focused: boolean, degraded: boolean): string {
  const out = ['lib-mde__block', `lib-mde__block--${p.kind}`]
  if (p.level) out.push(`lib-mde__block--h${p.level}`)
  if (p.raw) out.push('lib-mde__block--raw')
  // A block that draws anything in the gutter needs the gutter to exist. A list block opens one
  // through its kind; a QUOTE that holds list items needs one as well, and it cannot come from the
  // kind because most quotes hold none. The decision is read off the projection rather than off the
  // painted nodes, so it is the same in both modes: the ornaments are drawn only while the markers
  // are hidden, and an indent that came and went as the caret arrived would reflow the block.
  if (p.lines.some(l => l.gutter || l.task)) out.push('has-gutter')
  if (live) out.push('is-live')
  if (live && focused) out.push('is-caret')
  // The degraded state is about ONE block: the measurement behind it compares this block's
  // textarea with this block's painted layer, and only the live block has a textarea at all.
  // Marking the whole document would blank every painted block over one block's disagreement.
  if (live && degraded) out.push('is-degraded')
  return out.join(' ')
}

/**
 * The classes the gutter ornament of one painted line wears — the bullet, the number, the checkbox
 * — or null when that line has none.
 *
 * **The ornament is emitted for the LIVE block too, and that is what this function is for.** It
 * used to be drawn only while a block's markers were HIDDEN, on the stated ground that the shown
 * markers ARE the gutter, so an ornament would draw the bullet twice. That ground holds only while
 * the markers can be SEEN. An app whose theme sets `--lib-mde-mark-ink: transparent` — the escape
 * `styles/mdeditor.css` documents at the top, and the only way to keep the promise that the writer
 * never meets markdown — then draws NOTHING in the gutter of the block being typed in: the bullet,
 * the number and the checkbox all disappear as the caret arrives and come back when it leaves, so
 * the three list controls look like controls that did nothing.
 *
 * Which of the two a block wants is an APPEARANCE decision, and appearance belongs to the
 * stylesheet and never to this component. So the node is always emitted, the live one is marked
 * `is-live`, and the stylesheet hides that one by default; a theme that hides the markers shows it
 * with one rule. `tools/md-fidelity.mjs` holds the sheet to that default.
 *
 * The live ornament is INERT and is not the same element as the one on a block being read. The
 * live block carries a `<textarea>` over its whole box, so a button in its gutter could not be
 * reached by a pointer at all, and it would be a focus stop inside an `aria-hidden` layer. The
 * caret's own item is ticked with Ctrl+Enter.
 *
 * @param line The painted line.
 * @param reveal True for the live block, the one drawn with its markers shown.
 * @internal Exported for `tools/md-projection.mjs`, which holds this to both states.
 * `src/index.ts` does not re-export it: it is not part of the library's surface.
 */
export function ornamentClass(line: PaintedLine, reveal: boolean): string | null {
  const live = reveal ? ' is-live' : ''
  if (line.task) {
    // A different class in the live block, because it is a different element: `lib-mde__check` is
    // the pressable one, and everything that checks a painted checkbox — this component's own
    // handler and tools/md-layout.mjs, which presses one in three engines — finds it by that name.
    const box = reveal ? 'lib-mde__orn--check' : 'lib-mde__check'
    return `lib-mde__orn ${box}${line.task === 'checked' ? ' is-checked' : ''}${live}`
  }
  if (line.gutter) return `lib-mde__orn lib-mde__orn--${/\d/.test(line.gutter) ? 'num' : 'bullet'}${live}`
  return null
}

/**
 * Draw one block's painted text.
 *
 * The nodes flatten back to `p.text` exactly — the gate's `paint flattens to source` property
 * depends on it, and so does every offset the caret is put at. Ornaments (bullets, numbers,
 * checkboxes) are absolutely positioned and carry `data-orn`, so they add no advance width and the
 * offset walker steps over them. The one newline appended by the caller is NOT part of the text.
 */
function paintNodes(
  p: BlockProjection,
  opts: { reveal: boolean; realBold: boolean; onTask?: (line: number) => void; taskLabel: string },
): ReactNode[] {
  const out: ReactNode[] = []
  let si = 0
  for (let li = 0; li < p.lines.length; li++) {
    const line = p.lines[li]
    const kids: ReactNode[] = []

    // Drawn for the live block as well as for the ones being read — see ornamentClass, which says
    // why, and the stylesheet, which decides whether the live one is shown.
    const orn = ornamentClass(line, opts.reveal)
    if (orn && line.task && !opts.reveal) {
      const checked = line.task === 'checked'
      kids.push(
        <button
          key="orn"
          type="button"
          className={orn}
          data-orn=""
          // A real tab stop. It is drawn on the blocks being READ, which are not aria-hidden, so
          // it is reachable and pressable by keyboard like any other checkbox; the stylesheet
          // gives it a 24px target without moving it, because it carries no advance width.
          aria-label={opts.taskLabel}
          aria-pressed={checked}
          onMouseDown={e => e.preventDefault()}
          onClick={() => opts.onTask?.(li)}
        />,
      )
    } else if (orn) {
      // The live one, and every bullet or number: nothing here can be pressed, so it is a span and
      // it is hidden from the reader — the checkbox above is the one control inside the document.
      const number = !line.task && line.gutter && /\d/.test(line.gutter) ? line.gutter : null
      kids.push(
        <span key="orn" className={orn} data-orn="" aria-hidden="true">{number}</span>,
      )
    }

    while (si < p.spans.length && p.spans[si].end <= line.start) si++
    for (let k = si; k < p.spans.length && p.spans[k].start < line.end; k++) {
      const span = p.spans[k]
      const from = Math.max(span.start, line.start)
      const to = Math.min(span.end, line.end)
      if (to <= from) continue
      const text = p.text.slice(from, to)
      kids.push(span.styles.length === 0
        ? <Fragment key={k}>{text}</Fragment>
        : (
          <span key={k} className={runClass(span.styles, opts.realBold)} title={span.href}>
            {text}
          </span>
        ))
    }

    out.push(<span key={`l${li}`} className="lib-mde__line">{kids}</span>)
    // The line break, and anything else between two lines, as its own bytes. A CRLF's carriage
    // return is hidden by the scanner, so exactly one newline comes through here.
    const gap = li + 1 < p.lines.length ? p.lines[li + 1].start : p.text.length
    if (gap > line.end) out.push(p.text.slice(line.end, gap))
  }
  // An empty block still gets its line, and it must be an ELEMENT. A newline written immediately
  // after `<pre>` is dropped by the HTML parser, so a block whose only content is the appended
  // newline would come back from any server-rendered page with no line box at all — zero pixels
  // tall under a textarea one line tall, which is every blank line in every document. Putting a
  // span first means the newline is no longer the first character, so it survives. (Measured:
  // tools/md-layout.mjs, which is how this was found.)
  if (p.lines.length === 0) out.push(<span key="l0" className="lib-mde__line" />)
  return out
}

/* ------------------------------------------------------------------ offsets and points */

/** A text node and an offset in it. */
interface Spot { node: Node; offset: number }

/** Every text node of a painted layer that is really text — the ornaments are not. */
function textNodes(pre: HTMLElement): Text[] {
  const out: Text[] = []
  const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.parentElement?.closest('[data-orn]')) out.push(n as Text)
  }
  return out
}

/** Where a painted offset sits in the DOM, or null when the layer holds no text. */
function spotOf(pre: HTMLElement, offset: number): Spot | null {
  const nodes = textNodes(pre)
  let seen = 0
  for (const node of nodes) {
    const len = node.nodeValue?.length ?? 0
    if (offset <= seen + len) return { node, offset: offset - seen }
    seen += len
  }
  const last = nodes[nodes.length - 1]
  return last ? { node: last, offset: last.nodeValue?.length ?? 0 } : null
}

/** The painted offset a point on screen falls on. Ornaments are not text, so they read as 0. */
function offsetFromPoint(pre: HTMLElement, x: number, y: number): number {
  const finder = document as unknown as {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
    caretRangeFromPoint?: (x: number, y: number) => Range | null
  }
  const pos = finder.caretPositionFromPoint?.(x, y)
  const range = pos ? null : finder.caretRangeFromPoint?.(x, y)
  const node = pos ? pos.offsetNode : range?.startContainer
  const within = pos ? pos.offset : (range?.startOffset ?? 0)
  if (!node || !pre.contains(node)) return 0
  if (node.nodeType === Node.ELEMENT_NODE && (node as Element).closest('[data-orn]')) return 0
  if (node.parentElement?.closest('[data-orn]')) return 0
  let seen = 0
  for (const text of textNodes(pre)) {
    if (text === node) return seen + within
    seen += text.nodeValue?.length ?? 0
  }
  return seen
}

/** Where the caret sits on screen, measured on the painted layer the textarea is laid over. */
function pointOfOffset(pre: HTMLElement, offset: number): { x: number; top: number; bottom: number } | null {
  const spot = spotOf(pre, offset)
  if (!spot) return null
  const range = document.createRange()
  const len = spot.node.nodeValue?.length ?? 0
  range.setStart(spot.node, spot.offset)
  range.setEnd(spot.node, spot.offset)
  let rect = range.getBoundingClientRect()
  if (rect.height === 0) {
    // A collapsed range measures as nothing in some engines: measure one real character instead
    // and take the edge the caret would sit on.
    if (spot.offset < len) {
      range.setEnd(spot.node, spot.offset + 1)
      rect = range.getBoundingClientRect()
      return { x: rect.left, top: rect.top, bottom: rect.bottom }
    }
    if (spot.offset > 0) {
      range.setStart(spot.node, spot.offset - 1)
      rect = range.getBoundingClientRect()
      return { x: rect.right, top: rect.top, bottom: rect.bottom }
    }
    return null
  }
  return { x: rect.left, top: rect.top, bottom: rect.bottom }
}

/**
 * How far a scroller has to move for `[top, bottom]` to sit inside `[boxTop, boxBottom]`, with
 * `margin` to spare. Negative scrolls up, positive scrolls down, `0` means it is already in view.
 *
 * @internal Exported for `tools/md-layout.mjs`, which holds the arithmetic to a table of cases.
 * `src/index.ts` does not re-export it: it is not part of the library's surface.
 */
export function scrollShift(
  top: number, bottom: number, boxTop: number, boxBottom: number, margin: number,
): number {
  // A caret taller than the box it is in cannot be shown whole; show its top rather than its foot.
  if (top - margin < boxTop) return top - margin - boxTop
  if (bottom + margin > boxBottom) return bottom + margin - boxBottom
  return 0
}

/** Does this element scroll its own content, so moving it would move the caret? */
function scrolls(el: HTMLElement): boolean {
  const style = window.getComputedStyle(el)
  return /auto|scroll|overlay/.test(`${style.overflowY}${style.overflowX}`) &&
    (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)
}

/**
 * The FIRST document offset that maps to a painted offset.
 *
 * `toSource` gives the last one, which is what a caret wants (it sits after the markers that made
 * its line). A splice wants the first: the only byte the reveal scan hides is the carriage return
 * of a CRLF pair, so cutting or inserting at the last offset would land between the CR and its LF
 * and quietly change the document's line endings.
 */
function sourceEdge(p: BlockProjection, painted: number): number {
  const map = p.srcToPaint
  let low = 0
  let high = map.length - 1
  while (low < high) {
    const mid = (low + high) >> 1
    if (map[mid] < painted) low = mid + 1
    else high = mid
  }
  return p.block.start + low
}

/** Does real `font-weight` leave the advance width alone in the font this editor actually got? */
function boldIsSafe(sample: HTMLElement | null): boolean {
  if (!sample || typeof document === 'undefined') return false
  const style = window.getComputedStyle(sample)
  const probe = document.createElement('div')
  probe.setAttribute('aria-hidden', 'true')
  probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;top:0;left:-9999px'
  probe.style.font = style.font
  probe.style.fontFamily = style.fontFamily
  probe.style.fontSize = style.fontSize
  probe.style.letterSpacing = style.letterSpacing
  const plain = document.createElement('span')
  const heavy = document.createElement('span')
  plain.textContent = 'the quick brown fox jumps over the lazy dog 0123456789'
  heavy.textContent = plain.textContent
  heavy.style.fontWeight = '700'
  plain.style.fontWeight = style.fontWeight
  probe.append(plain, heavy)
  document.body.appendChild(probe)
  const same = Math.abs(plain.getBoundingClientRect().width - heavy.getBoundingClientRect().width) < 0.01
  probe.remove()
  return same
}

/* ------------------------------------------------------------------ commands */

/**
 * The controls that are a plain edit of the document string, by id.
 *
 * There is no `table` entry, and there was one until it was taken out. It dropped
 * `| Column | Column |` into the document and left the writer looking at a mono band of pipes to
 * repair by hand — the header inserting syntax, which is the one thing the header may not do. A
 * table cannot be painted here either: aligning cells into columns needs advance width, and the
 * caret belongs to a textarea that would not move with it. Tables stay a raw-source construct
 * (see the `table` kind in `markdown/blocks.ts` and the note on {@link MarkdownToolId}).
 *
 * There is no `image` entry either, and no `link` one, for the same reason the table went: pressing
 * them used to write `![]()` and `[text]()` — syntax, painted literally, with nowhere to type an
 * address, and painted as NOTHING AT ALL in an app that hides its markers. Both open a dialog
 * instead and write through {@link pictureEdit} and {@link linkEdit}. (Link with the caret already
 * inside a link is the one direction that needs no dialog: it unlinks.)
 */
const EDITS: Partial<Record<MarkdownToolId, (source: string, a: number, b: number) => MarkdownEdit>> = {
  bold: toggleBold,
  italic: toggleItalic,
  strike: toggleStrikethrough,
  code: toggleInlineCode,
  bullet: toggleBulletList,
  ordered: toggleOrderedList,
  task: toggleTaskItem,
  quote: toggleQuote,
  rule: insertHorizontalRule,
  fence: (s, a, b) => toggleCodeFence(s, a, b),
  // Every level, and the way back out of one. The header reaches 4 to 6 and "Normal text" through
  // its style menu; they are ordinary ids all the same, so `run('h5')` works and an app may draw
  // its own buttons for them.
  paragraph: (s, a, b) => heading(s, a, b, 0),
  h1: (s, a, b) => heading(s, a, b, 1),
  h2: (s, a, b) => heading(s, a, b, 2),
  h3: (s, a, b) => heading(s, a, b, 3),
  h4: (s, a, b) => heading(s, a, b, 4),
  h5: (s, a, b) => heading(s, a, b, 5),
  h6: (s, a, b) => heading(s, a, b, 6),
}

/** What the caret is inside, read off the painted runs and the block's kind. */
function marksAt(p: BlockProjection, kind: BlockKind, at: number): MarkdownMarks {
  const marks: MarkdownMarks = {}
  const offset = Math.max(0, Math.min(at, p.text.length))
  const line = p.lines.find(l => offset >= l.start && offset <= l.end)
  const span = p.spans.find(s => offset >= s.start && offset < s.end)
    ?? p.spans.find(s => offset > s.start && offset <= s.end)
  // A CODE BLOCK IS NOT A CODE SPAN, however the scanner paints it. Every run of a fenced block and
  // of four-space code carries the `code` style, because the BLOCK is code — and reading that back
  // as an inline mark told the header the caret was inside a backtick pair. The inline-code control
  // is disabled inside a code block (pressing it would splice a backtick into the writer's
  // program), so it was drawn LIT AND OFF: a control that says "press me to leave this" and cannot
  // be pressed at all. The block's own code-ness is reported once, below, as `fence`.
  const inCode = kind === 'fence' || kind === 'indented-code'
  for (const style of span?.styles ?? []) {
    if (style === 'bold') marks.bold = true
    else if (style === 'italic') marks.italic = true
    else if (style === 'strike') marks.strike = true
    else if (style === 'code') { if (!inCode) marks.code = true }
    else if (style === 'link') marks.link = true
    else if (style === 'image') marks.image = true
  }
  // The heading level of the LINE the caret is on, never of the block. A heading block is one line
  // PLUS ITS LINE BREAK, so the caret can stand after that break — on the empty line a writer makes
  // by pressing Enter at the end of a title — and "Heading 1" there is a lie the style menu told
  // about a line that is already a paragraph. Reading the line is also the only way a heading
  // written inside a quote or a list item can report itself, because the block's kind cannot.
  if (line?.heading) marks.heading = line.heading as HeadingLevel
  if (kind === 'fence' || kind === 'indented-code') marks.fence = true
  if (kind === 'quote') marks.quote = true
  if (p.raw) marks.raw = true
  if (kind === 'list') {
    if (line?.task) marks.list = 'task'
    else if (line?.gutter) marks.list = /\d/.test(line.gutter) ? 'ordered' : 'bullet'
  }
  return marks
}

/* ------------------------------------------------ commands that reach across blocks */

/**
 * The controls that write an inline marker pair around the selection rather than rewriting lines,
 * and the OTHER spellings markdown has for the same mark.
 *
 * `style` is the name the scanner paints the mark with. `spellings` are the alternatives, and they
 * are not decoration: a line that already begins or ends with `**bold**` cannot take a second `**`
 * pair around the whole of it without the two colliding into a run of four, which no removal can
 * read back as a pair — so the button would light and never turn off again. Written `__…__` the
 * two pairs sit side by side, the page reads one bold line, and the writer's own pair survives.
 * Strikethrough and inline code have one spelling each, so a line of theirs that would collide is
 * left exactly as the writer had it rather than having its markers deleted. See {@link markLine}.
 */
const INLINE_STYLE: Partial<Record<MarkdownToolId, InlineMark>> = {
  bold: { style: 'bold', spellings: ['__'] },
  italic: { style: 'italic', spellings: ['_'] },
  strike: { style: 'strike', spellings: [] },
  code: { style: 'code', spellings: [] },
}

/** One inline mark: what the scanner calls it, and the other ways markdown writes it. */
export interface InlineMark {
  /** The name the scanner paints this mark with. */
  style?: InlineStyleName
  /** The other spellings of the same mark, tried in order when the first one would collide. */
  spellings?: readonly string[]
}

/**
 * The block kinds whose text carries inline markdown.
 *
 * The same set as `INLINE_KINDS` in `markdown/scan.ts`, for the same reason: `**` written into a
 * fence, into indented code or into a raw band is not a marker at all — it is two characters the
 * writer has to delete again. A command that reaches across blocks has to step over them.
 */
const INLINE_BLOCKS: ReadonlySet<BlockKind> = new Set<BlockKind>([
  'heading', 'setext', 'paragraph', 'list', 'quote',
])

/**
 * What the picture dialog reads as an address rather than as a name.
 *
 * The same shape `LOOKS_LIKE_URL` has in `markdown/commands.ts`, which is what `insertImage` uses
 * to make the same decision about a selection it is handed. The dialog has to make it one step
 * earlier, before it calls the command, so it can put the writer's selection in the right field.
 */
const URLISH = /^(?:[a-z][a-z0-9+.-]*:\/\/|mailto:|www\.)\S*$/i

/** One stretch of ordinary text an inline command may act on: one line's own content. */
interface InlineTarget {
  /** Offset of the first byte of the line's text, after every marker the scanner hides. */
  start: number
  /** Offset one past its last byte, before every marker the scanner hides. */
  end: number
  /**
   * The whole painted line this came from, block markers included — the row the writer is looking
   * at. It is what an edit to the line is judged against: a command may change how the row is
   * drawn and may never change WHICH bytes are drawn on it. See {@link unmarkLine}.
   */
  lineStart: number
  /** Offset one past the line's last byte, trailing markers included. */
  lineEnd: number
}

/**
 * The lines an inline command may act on inside a document range, with each line's MARKERS left out.
 *
 * The bounds come from the scanner rather than from a second reading of the line here: a painted
 * line begins after everything the projection hides — a quote's `>`, a list marker, a task box, a
 * heading's hashes, an emphasis marker — and ends before it.
 *
 * The two ends are asked different questions on purpose. `toSource` gives the LAST source offset of
 * a painted one, which is what the start wants (inside the markers that made the line), and
 * {@link sourceEdge} gives the FIRST, which is what the end wants. The other way round, a line that
 * already reads `**bold**` comes back as `bold**` — and the command would then wrap that, instead
 * of recognising it and taking the marks off.
 */
function inlineTargets(source: string, start: number, end: number): InlineTarget[] {
  const out: InlineTarget[] = []
  const blocks = splitBlocks(source)
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]
    if (!INLINE_BLOCKS.has(b.kind) || b.end <= start || b.start >= end) continue
    // The same inner slice the editor lets a caret into: the line break that separates two blocks
    // belongs to neither of them.
    const last = i === blocks.length - 1
    const cut = last ? 0 : b.text.endsWith('\r\n') ? 2 : b.text.endsWith('\n') ? 1 : 0
    const inner: Block = cut === 0 ? b : { ...b, end: b.end - cut, text: b.text.slice(0, b.text.length - cut) }
    const p = scanBlock(source, inner, {})
    for (const line of p.lines) {
      const from = Math.max(p.toSource(line.start), start)
      const to = Math.min(sourceEdge(p, line.end), end)
      if (to <= from || source.slice(from, to).trim() === '') continue
      // The widest span whose visible text is this line: the first source offset that paints at
      // its start (in FRONT of the markers that made it) and the last that paints at its end.
      out.push({ start: from, end: to, lineStart: sourceEdge(p, line.start), lineEnd: p.toSource(line.end) })
    }
  }
  return out
}

/**
 * Run an inline command over a range that covers more than one block, one LINE at a time.
 *
 * WHY NOT ONCE OVER THE WHOLE RANGE, which is what Ctrl+A and then Bold used to do: markdown reads
 * an emphasis marker inside one block, inside one list item, and after a quote's `>`. A pair
 * wrapped around a whole note therefore formats NOTHING. It also swallows the first heading's hash
 * — `**# Session one` is a paragraph that opens with two stars, so the heading is gone — and it
 * cannot be pressed off again, because the second press no longer holds the whole note and nests
 * another pair inside the first.
 *
 * So each line is handed to the same command a caret on that line alone would run, with the line's
 * own markers left outside it. One direction is decided for the whole range before anything is
 * written: in a note where one paragraph is already bold, Bold must bold the rest rather than
 * invert it line by line. Which way a line would go is asked of the COMMAND — a removal is always
 * shorter than the text it came from — and never read off the bytes here. There is one
 * implementation of what a marker is, and it is `markdown/commands.ts`. The single thing written
 * here rather than there is the alternative SPELLING of a mark, and even that is kept only when
 * `commands.ts` can read it back off again — see {@link markLine}.
 *
 * @param source The document.
 * @param selStart Selection start, in document offsets.
 * @param selEnd Selection end.
 * @param command The inline command to run, such as `toggleBold`.
 * @returns The edit, with the whole range still selected, so the button can be pressed again to
 *   take the marks off.
 * @internal Exported for `tools/md-layout.mjs`, which holds this to a table of cases.
 * `src/index.ts` does not re-export it: it is not part of the library's surface.
 */
export function inlineAcrossBlocks(
  source: string, selStart: number, selEnd: number, command: MarkdownCommand,
  mark: InlineMark,
): MarkdownEdit {
  const start = Math.max(0, Math.min(selStart, selEnd))
  const end = Math.min(source.length, Math.max(selStart, selEnd))
  const targets = inlineTargets(source, start, end)
  if (targets.length === 0) return { source, selStart: start, selEnd: end }

  // Which way each line would go, asked of the command itself. A target hugs its markers — that is
  // what a painted line's bounds mean — so a line that is already marked is one the command
  // recognises and shortens.
  const marked = targets.map(t => command(source, t.start, t.end).source.length < source.length)
  // WHICH DIRECTION THE WHOLE PRESS TAKES, and why "is every line marked" was the wrong question.
  //
  // A line that no spelling can mark reversibly is left exactly as it was, which is right: the
  // button visibly does nothing there rather than quietly costing the writer bytes (see markLine).
  // But such a line never BECOMES marked, so it held the whole range in the marking direction for
  // ever. Ctrl+A, Bold, Bold: the second press found one unmarked line, went marking again, was
  // refused again, and changed nothing at all — the writer left holding markers they never typed
  // with the control that made them now inert. Measured over the fixture corpus, 9 of the 30
  // documents were in that state, each because of ONE line: a paragraph ending in a bare autolink,
  // a nested task item, a line of trailing spaces.
  //
  // So the vote is taken among the lines this press can really act on. A marked line votes to
  // unmark; a line that can be marked votes to mark; a line that can be neither does not vote, and
  // a range where nobody votes to unmark stays a marking press. `every` stops at the first line
  // that can still be marked, so the second question is asked only while the answer is in doubt —
  // never on the first press over a note with nothing marked in it.
  const allMarked = marked.some(Boolean) &&
    targets.every((t, i) => marked[i] || markLine(source, t, command, mark) === source)

  // Last target first, so an edit never moves the offsets of the targets still to come.
  let out = source
  for (let i = targets.length - 1; i >= 0; i--) {
    out = allMarked
      ? unmarkLine(out, targets[i], command)
      : marked[i] ? out : markLine(out, targets[i], command, mark)
  }

  // A MARKING PRESS MUST LEAVE NOTHING IT COULD MARK, and that is what the vote above reads back.
  //
  // Whether a line can be marked reversibly is a question about the BLOCK it is in (markLine, and
  // visibleBlock behind it), so marking its neighbours can change the answer. One pass therefore
  // left lines behind that it would now accept — and the vote then read that as "something here is
  // still unmarked", so the NEXT press went marking again instead of taking the marks off. Ctrl+A,
  // Inline code, Inline code over images.md: the first press marked six lines and refused
  // `four>) both keep every byte.`, the second press marked exactly that line and nothing else, and
  // the document was two bytes longer every time round. The writer never got their note back.
  //
  // So the press goes on until a pass writes nothing: its own output then holds no line it could
  // mark, which is precisely the state the vote calls "now take them off". The first pass is left
  // exactly as it was — the offsets and the `marked` answers it uses are the ones measured against
  // `source` — so a document where one pass already reached that state comes back byte for byte.
  if (!allMarked) {
    for (let pass = 0; pass < targets.length; pass++) {
      const before = out
      const again = inlineTargets(out, start, end + (out.length - source.length))
      for (let i = again.length - 1; i >= 0; i--) {
        const t = again[i]
        // Asked of the command, as above: a line it shortens is a line already marked.
        if (command(out, t.start, t.end).source.length < out.length) continue
        out = markLine(out, t, command, mark)
      }
      if (out === before) break
    }
  }
  return { source: out, selStart: start, selEnd: end + (out.length - source.length) }
}

/**
 * Must an inline command be applied one LINE at a time, rather than once around the selection?
 *
 * Markdown reads emphasis inside one block, inside one list item and after a quote's `>`, so a
 * marker pair written around more than one line formats nothing at all — and a pair written around
 * a whole line swallows that line's own markers: `**# Session one` is a paragraph opening with two
 * stars, and the heading is gone.
 *
 * THE TEST USED TO BE WHETHER THE SELECTION SPANNED BLOCKS. A note that is one block long spans
 * none, so Ctrl+A and then Bold went on un-typing the heading of every short note — which is most
 * notes, and is the shape the repair was written for in the first place. The test is what the
 * selection really covers: exactly one line's own text, that line's markers excluded, is the only
 * thing one pair can serve.
 *
 * @param source The document.
 * @param selStart Selection start, in document offsets.
 * @param selEnd Selection end.
 * @internal Exported for `tools/md-projection.mjs`. `src/index.ts` does not re-export it.
 */
export function isPerLine(source: string, selStart: number, selEnd: number): boolean {
  if (selEnd <= selStart) return false
  const targets = inlineTargets(source, selStart, selEnd)
  if (targets.length !== 1) return targets.length > 1
  return targets[0].start !== selStart || targets[0].end !== selEnd
}

/**
 * What the writer SEES of the whole BLOCK holding `at`: the block painted as the editor really
 * paints it, every marker hidden.
 *
 * THE BLOCK, AND NOT THE LINE — and that is the second half of a reported fault. This used to scan
 * the line's own bytes as a paragraph of their own, which is cheap and wrong in the one place it
 * decides anything: emphasis is matched across a whole block, and a link's or a picture's
 * destination may run over a line break. A pair written around one line could then pair with a
 * marker on the line ABOVE instead of its own partner and leave both of them on the screen, while
 * the test said nothing had changed because it never looked at the line that broke it. Two of the
 * thirty fixtures did exactly that under Ctrl+A and Bold:
 *
 *   `**bold that runs over a line` / `break** must still paint.`   (hard-wrapped.md)
 *   `[a link](<one` / `two>) and ![a picture](<three`              (images.md)
 *
 * It is read off the document as it stands rather than from remembered offsets, so an edit already
 * made to a LATER line of the same block appears in the before and in the after alike and cancels.
 */
function visibleBlock(source: string, at: number): string {
  const blocks = splitBlocks(source)
  const block = blocks[blockAt(blocks, at)]
  return block ? scanBlock(source, block, {}).text : ''
}

/**
 * Take the mark off ONE line — but only where doing so leaves what the writer sees unchanged.
 *
 * WHAT THE OLD TEST GOT WRONG: it refused any line whose text still held a marker CHARACTER. That
 * is ordinary prose — `**snake_case**`, `**2*3**`, `**a_b**` — so after Ctrl+A and Bold the button
 * would not take the marks off those lines again, and the writer was left holding markers they
 * never typed with no control left that could remove them.
 *
 * The honest question is not which characters are in the line but what the edit DOES to it: taking
 * a mark off may change how a row is drawn and may never change WHICH bytes are drawn on it. That
 * one test refuses `**a** **b**`, where removing the outer pair strands the inner two markers and
 * puts two literal `**` on the page, and accepts every line that really is one pair around one
 * run, whatever is written inside it.
 *
 * The question is asked of the whole BLOCK (see {@link visibleBlock}), because a marker pair on one
 * line can strand a marker on the line above it.
 */
function unmarkLine(source: string, t: InlineTarget, command: MarkdownCommand): string {
  const next = command(source, t.start, t.end)
  if (next.source.length >= source.length) return source
  return visibleBlock(next.source, t.lineStart) === visibleBlock(source, t.lineStart) ? next.source : source
}

/**
 * Mark ONE line, in a way the same button can take off again.
 *
 * WHY REVERSIBILITY IS THE TEST. `The party met the **innkeeper**.` wrapped in a second pair is
 * `**The party met the **innkeeper**.**`, and both this editor and the page that shows the saved
 * note read that as one bold sentence with no marker visible anywhere — measured in both — so the
 * writer's own pair costs nothing and stays exactly where they typed it. A line that BEGINS or
 * ENDS with a marked run is the case that cannot: `**Alice** met Bob.` would become
 * `****Alice** met Bob.**`, and a run of four asterisks is not a pair the removal can find again,
 * so the button would light and never turn off.
 *
 * The previous answer was to delete the writer's markers first and then wrap, which made Bold,
 * Bold a silent way to lose emphasis somebody had typed by hand: the second press handed back a
 * document that had never existed, and nothing on screen said so. So the alternative SPELLING is
 * tried before anything of the writer's is touched, and a line that no spelling can mark
 * reversibly is left exactly as it is — the button visibly does nothing there rather than quietly
 * costing bytes.
 */
function markLine(source: string, t: InlineTarget, command: MarkdownCommand, mark: InlineMark): string {
  const shown = visibleBlock(source, t.lineStart)
  const tries: MarkdownEdit[] = [command(source, t.start, t.end)]
  for (const spelling of mark.spellings ?? []) {
    tries.push({
      source: source.slice(0, t.start) + spelling + source.slice(t.start, t.end) + spelling + source.slice(t.end),
      selStart: t.start + spelling.length,
      selEnd: t.end + spelling.length,
    })
  }
  for (const next of tries) {
    if (next.source === source) continue
    const to = t.lineEnd + (next.source.length - source.length)
    // 1. NOTHING NEW ON SCREEN. A pair that collides with markers the writer already typed leaves
    //    one of them showing: `2*3*4 equals 24` wrapped in `**` paints as `234 equals 24**`,
    //    because the single stars eat into the pair and strand its other half. A marker the
    //    writer can SEE is the one thing the header may not produce. Asked of the whole BLOCK: the
    //    marker it collides with can be on another line of it, inside a destination that runs over
    //    a line break or half of a pair the writer wrote across one.
    if (visibleBlock(next.source, t.lineStart) !== shown) continue
    // 2. THE SAME BUTTON TAKES IT OFF AGAIN — asked through the very path the next press takes,
    //    not through a convenient pair of offsets. `**Alice** met Bob.` wrapped again reads as one
    //    bold line, so test 1 is happy, but the four asterisks it opens with are not a pair any
    //    removal can find, and the button would light and never turn off.
    const again = inlineTargets(next.source, t.lineStart, to)
    if (again.length === 1 && unmarkLine(next.source, again[0], command) === source) return next.source
  }
  return source
}

/**
 * An address a markdown destination can carry without losing a character of it.
 *
 * `commands.ts` wraps a destination holding a space or a bracket in `<>`, and DROPS any `<` or `>`
 * inside it, because those would end the destination early. Dropping them is silent: the writer
 * pastes an address, the dialog accepts it, and what is saved points somewhere else. Percent
 * encoding is the same address written so markdown can hold it, and every browser reads it back.
 */
const safeDest = (url: string) => url.replace(/</g, '%3C').replace(/>/g, '%3E')

/**
 * What the picture control will write, or `null` when there is nothing to write.
 *
 * The button used to write `![]()` and stop there: five characters of syntax, painted literally,
 * with nowhere to type an address.
 *
 * A PICTURE NEEDS AN ADDRESS, and a name is not one. With only a name the editor painted a tidy
 * chip reading "the tavern cellar" while the saved page drew `<img src="">` — a broken image, and
 * the one place the two views disagreed about what the writer had made. The Name field comes first
 * and takes the focus, so filling in only that one is the likeliest way to reach it. This answers
 * null while there is no address, and the dialog's Insert button is off exactly while it does.
 *
 * @param source The document.
 * @param sel Where the picture goes, in document offsets.
 * @param fields What the writer typed into the dialog.
 * @internal Exported for `tools/md-layout.mjs`. `src/index.ts` does not re-export it.
 */
export function pictureEdit(
  source: string, sel: MarkdownSelection, fields: { alt: string; url: string },
): MarkdownEdit | null {
  const alt = fields.alt.trim()
  const url = fields.url.trim()
  if (url === '') return null
  return insertImage(source, sel.start, sel.end, { alt, url: safeDest(url) })
}

/**
 * Link text a markdown link can carry without losing a character of it.
 *
 * `]` closes the text and `[` opens a pair inside it, so a writer who names a link `the [red] door`
 * would get `[the [red] door](…)`, which is not a link: the page prints the brackets and the
 * address as ordinary words. A backslash is how markdown holds those two characters, this editor
 * hides the backslash and paints the bracket (`scan.ts`), and every reader resolves it — so the
 * name reaches the document as the writer typed it. Nothing else is touched.
 */
const safeText = (text: string) => text.replace(/([[\]])/g, '\\$1')

/**
 * What the link control will write, or `null` when there is nothing to write.
 *
 * THE BUTTON USED TO WRITE `[text]()` AND STOP THERE, with the caret parked between the
 * parentheses ready for an address. That works only while the writer can SEE the parentheses. In
 * an app whose theme paints the markers transparent — which is what "the writer never meets
 * markdown" forces, and what tabletopdlc does — the writer types the address into four bytes that
 * are not on the screen, or types nothing and the saved page carries `<a href="">`: an anchor that
 * goes nowhere, made by a control that looked like it had done nothing. Pressed with a bare caret
 * it wrote those four invisible bytes into the middle of a sentence.
 *
 * So Link asks, exactly as Picture does, and the rule is the same one: an ADDRESS is the field
 * neither control can invent, and this answers null while there is none — which is exactly when
 * the dialog's Insert button is off. A link with no TEXT is not refused, because there is an honest
 * reading of it: the address names itself, which is already what {@link applyLink} does with a
 * selection that is a URL.
 *
 * @param source The document.
 * @param sel The words the link points from, in document offsets.
 * @param fields What the writer typed into the dialog.
 * @internal Exported for `tools/md-projection.mjs`. `src/index.ts` does not re-export it.
 */
export function linkEdit(
  source: string, sel: MarkdownSelection, fields: { text: string; url: string },
): MarkdownEdit | null {
  const url = fields.url.trim()
  if (url === '') return null
  const text = fields.text.trim()
  return applyLink(source, sel.start, sel.end, {
    url: safeDest(url),
    text: text === '' ? safeText(url) : safeText(text),
  })
}

/**
 * Where the caret belongs once a DIALOG has written: one byte past what was written, collapsed.
 *
 * WHY IT IS MEASURED HERE RATHER THAN TAKEN FROM THE EDIT. `applyLink` and `insertImage` answer a
 * different question. Pressed on a selection, they leave the NAME selected so it can be typed over,
 * which is right for a button that turned words the writer had already chosen into a link. It is
 * exactly wrong after a dialog: the writer has just TYPED that name into a field and pressed
 * Insert, so the selection handed back holds the words they typed — and the very next keystroke
 * deletes them. Press Enter instead, the keystroke that starts the next bullet, and the line break
 * lands INSIDE the link: `[\n](https://…)` is not a link any more, so the editor paints the
 * brackets and the address as ordinary text and the saved page prints them too.
 *
 * The end of the written bytes is found by diffing, not by counting the parts of what was written:
 * one implementation of what a link and a picture look like is enough, and it is `commands.ts`.
 * Where the two strings can be read as differing over more than one span — an insert beside bytes
 * it repeats — every reading ends at the same painted place, and the caret is collapsed, so
 * nothing of the writer's is held selected under either.
 *
 * @param before The document as it was.
 * @param edit What the dialog wrote.
 * @returns The collapsed caret, never inside a CRLF pair.
 * @internal Exported for `tools/md-projection.mjs`. `src/index.ts` does not re-export it.
 */
export function caretAfterInsert(before: string, edit: MarkdownEdit): MarkdownSelection {
  const after = edit.source
  if (after === before) {
    const at = outOfCrlf(after, Math.max(edit.selStart, edit.selEnd))
    return { start: at, end: at }
  }
  let head = 0
  const most = Math.min(before.length, after.length)
  while (head < most && before[head] === after[head]) head++
  let tail = 0
  while (tail < most - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++
  const at = outOfCrlf(after, after.length - tail)
  return { start: at, end: at }
}

/**
 * Where an open dialog will write NOW, or `null` when it can no longer land where it was aimed.
 *
 * A dialog takes its offsets when the button is pressed, because it then takes the focus and the
 * selection it was aimed at is gone from the screen. Those offsets name bytes, and bytes move: the
 * caller may hand down a new document, an undo may arrive, another writer's edit may land. Nothing
 * closed the dialog when that happened, so Insert spliced the link into whatever now sits at those
 * numbers — `A new first line.` typed above a sentence put the link four words to the left of the
 * words it was pointing at, and a sentence that had been deleted took the link to the end of the
 * note.
 *
 * So the aim is re-measured against the document as it now stands. A change wholly AFTER the aim
 * leaves it alone; a change wholly BEFORE it moves it by what the change added or took away; a
 * change that reaches INTO it cannot be re-aimed at all, and the dialog must close rather than
 * write. The answer is then read back — the bytes at the new aim must be the bytes it was aimed at
 * — so no arithmetic is trusted that the document does not confirm.
 *
 * @param openedOn The document as it was when the button was pressed.
 * @param now The document as it stands.
 * @param at Where the press aimed, in offsets into `openedOn`.
 * @internal Exported for `tools/md-projection.mjs`. `src/index.ts` does not re-export it.
 */
export function dialogAim(openedOn: string, now: string, at: MarkdownSelection): MarkdownSelection | null {
  if (now === openedOn) return at
  let head = 0
  const most = Math.min(openedOn.length, now.length)
  while (head < most && openedOn[head] === now[head]) head++
  let tail = 0
  while (tail < most - head && openedOn[openedOn.length - 1 - tail] === now[now.length - 1 - tail]) tail++
  // The span of the OLD document the change replaced, and what it added or took away.
  const to = openedOn.length - tail
  const delta = now.length - openedOn.length
  const aim = to <= at.start
    ? { start: at.start + delta, end: at.end + delta }
    : head >= at.end ? at : null
  if (!aim || aim.start < 0 || aim.end > now.length) return null
  return now.slice(aim.start, aim.end) === openedOn.slice(at.start, at.end) ? aim : null
}

/**
 * What Enter must write when the caret stands at the end of a heading that ENDS the document.
 *
 * A heading block is one line PLUS its line break, so pressing Enter at the end of a title that is
 * the last thing in the note leaves the caret inside the heading block: the style menu says
 * Heading 1 for a line that is about to be a paragraph, the empty line is painted at heading
 * metrics, and "Normal text" finds no heading syntax on it to clear, so it does nothing. It is the
 * second thing a writer meets, straight after typing the title.
 *
 * ONE line break, and the caret on the row it makes. This used to write TWO, to push the caret out
 * of the heading block altogether — `splitBlocks('# Title\n')` is one block, that trailing break
 * being the heading's own, so a single break leaves the caret inside it. What that cost is the
 * second thing a writer meets, and it is worse than what it bought: Enter at the end of a title
 * moved the caret TWO rows and left an empty row standing between the title and the words being
 * typed, where every other Enter in the document moves one. A writer who pressed Enter and then
 * Backspace to close the gap got the heading back, which is not what Backspace looked like it would
 * do either.
 *
 * What the second break was defending is already defended somewhere better. `marksAt` reads the
 * heading of the LINE the caret is on and never the block's, so the style menu on that new row says
 * Normal text — which is true, and it is what the row becomes the moment anything is typed on it
 * (`# Title\nx` is a heading and then a paragraph). The one thing left is that the empty row is
 * still painted at the block's heading metrics until that first character arrives; a row with
 * nothing on it shows only its height, and that is a smaller price than a byte the writer never
 * asked for.
 *
 * Answers null for every other press, Enter at the end of a heading with anything after it
 * included: there the next block already exists and the ordinary line break is right.
 *
 * @param source The document.
 * @param sel The selection, in document offsets.
 * @internal Exported for `tools/md-layout.mjs`. `src/index.ts` does not re-export it.
 */
export function headingExit(source: string, sel: MarkdownSelection): MarkdownEdit | null {
  if (sel.start !== sel.end || sel.start !== source.length || source.endsWith('\n')) return null
  const blocks = splitBlocks(source)
  const kind = blocks[blockAt(blocks, sel.start)]?.kind
  if (kind !== 'heading' && kind !== 'setext') return null
  // The document's own line ending, so a CRLF note does not end up holding two kinds of it. That
  // is also why this press is still written here rather than handed to the textarea, which agrees
  // with it byte for byte in an LF document and cannot type a carriage return at all.
  const br = source.includes('\r\n') ? '\r\n' : '\n'
  const at = source.length + br.length
  return { source: source + br, selStart: at, selEnd: at }
}

/* ------------------------------------------------ the document as a textarea can hold it */

/**
 * The string a `<textarea>` really holds when it is handed `text`.
 *
 * The HTML specification normalises a textarea's value to LF: a CRLF pair AND a lone carriage
 * return both come back as `\n`. {@link sourceText} already takes the CR out of every pair, and
 * the painted layer hides it (`markdown/scan.ts`); a LONE carriage return is the one neither of
 * them touches, and it is one byte wide either way, so every offset on both sides still names the
 * same place.
 *
 * WHY EVERY DIFF MUST BE AGAINST THIS AND NOT AGAINST THE BYTES THE EDITOR BELIEVES ARE THERE: a
 * keystroke is found by diffing the box's new value against its old one. Diff it against a string
 * holding a `\r` that the box itself shows as `\n` and the FIRST difference found is that carriage
 * return rather than the keystroke — so the splice rewrites everything from there to the end, and
 * in a CRLF document that rewrite puts LF where the writer had CRLF. One lone carriage return
 * anywhere above the caret was enough to change bytes nobody had touched, on the first keystroke,
 * in both views.
 *
 * A lone carriage return is still not a LINE ENDING here (see the note on the component). This is
 * the narrower promise that it costs the writer nothing.
 */
const asTextarea = (text: string) => (text.includes('\r') ? text.replace(/\r/g, '\n') : text)

const clampOffset = (offset: number, length: number) => (offset < 0 ? 0 : offset > length ? length : offset)

/** How many of `list`'s ascending entries sit before `at`. */
function countBefore(list: readonly number[], at: number): number {
  let low = 0
  let high = list.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (list[mid] < at) low = mid + 1
    else high = mid
  }
  return low
}

/** The document as a `<textarea>` is able to hold it, with the maps back to the real bytes. */
export interface SourceText {
  /** The document with the carriage return of every CRLF pair taken out. */
  text: string
  /** True when the document already uses CRLF, so a new line break has to be written as one. */
  crlf: boolean
  /**
   * Where a textarea offset lands in the document.
   *
   * An offset that names a line break lands in FRONT of the pair, never between its two bytes: a
   * splice there would leave a lone carriage return, the one line ending this editor cannot read.
   */
  toDoc: (offset: number) => number
  /** Where a document offset lands in the textarea. */
  toText: (offset: number) => number
}

/**
 * Convert a document into what a textarea can hold, and back.
 *
 * The HTML specification normalises the value of a `<textarea>` to LF, in all three engines, so a
 * markdown view handed the raw document loses the carriage return of every CRLF pair on the first
 * keystroke. Worse and quieter: every offset such a view reports counts no carriage returns while
 * the document is full of them, so a toolbar command pressed while editing markdown splices
 * somewhere else entirely — a whole line out, in a long document. The painted view already defends
 * this by hiding the CR (see `markdown/scan.ts`); this is the same defence for the view that has no
 * projection to hide anything in.
 *
 * A document with no carriage return in it pays nothing: it gets itself back, and two clamps.
 *
 * @param source The document.
 * @internal Exported for `tools/md-layout.mjs`, which holds both maps to a table of cases.
 * `src/index.ts` does not re-export it.
 */
export function sourceText(source: string): SourceText {
  if (!source.includes('\r\n')) {
    return {
      text: source,
      crlf: false,
      toDoc: offset => clampOffset(offset, source.length),
      toText: offset => clampOffset(offset, source.length),
    }
  }
  // Where each hidden carriage return sits, in both spellings. Each map is then a count of the
  // pairs in front of an offset: a binary search over as many numbers as the document has pairs,
  // not over as many as it has bytes.
  const inDoc: number[] = []
  const inText: number[] = []
  let text = ''
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '\r' && source[i + 1] === '\n') { inDoc.push(i); inText.push(text.length); continue }
    text += source[i]
  }
  return {
    text,
    crlf: true,
    toDoc: (offset) => {
      const at = clampOffset(offset, text.length)
      return at + countBefore(inText, at)
    },
    toText: (offset) => {
      const at = clampOffset(offset, source.length)
      return at - countBefore(inDoc, at)
    },
  }
}

/* ------------------------------------------ the scan store: cost proportional to the edit */

/** One block as the editor draws it: the slice that is editable, and its projection. */
interface BlockView {
  /** The block, with the line break that separates it from the next one taken off the end. */
  block: Block
  /** Where the block really ends, separator included, so a join knows what to delete. */
  outerEnd: number
  /** The painted form at the block's real place in the document. This is what the caret rides on. */
  projection: BlockProjection
  /**
   * The same painted form as the scanner made it, whose identity holds while the block's bytes do.
   *
   * This is what goes to the painted layer, because painting reads nothing absolute — only the
   * text, the lines, the runs' own offsets and the kind, all measured from the start of the block.
   * An edit somewhere else in the note therefore leaves this object alone, and React skips the
   * block instead of drawing it again.
   */
  paint: BlockProjection
}

/**
 * The same projection, moved `delta` bytes along the document.
 *
 * Nearly every field of a projection is block-relative, so a block whose bytes did not change never
 * has to be scanned again because an edit before it moved it. Only three things know where the
 * block sits: its own start and end, the absolute `source` of each painted run, and the two
 * conversion functions.
 *
 * The runs are moved only if somebody asks for them. A note of five hundred blocks would otherwise
 * pay for five hundred blocks' worth of runs on every keystroke — the cost this store exists to
 * remove — and a block that is not being redrawn never reads them. The store only ever moves a
 * projection the scanner made, never one that has already been moved, so this spread cannot find a
 * getter and the chain never grows.
 */
function shiftProjection(p: BlockProjection, delta: number): BlockProjection {
  if (delta === 0) return p
  const block: Block = { ...p.block, start: p.block.start + delta, end: p.block.end + delta }
  const size = block.end - block.start
  const painted = p.text.length
  const hold = (n: number, lo: number, hi: number) => (n < lo ? lo : n > hi ? hi : n)
  let spans: PaintedSpan[] | null = null
  return {
    ...p,
    block,
    get spans(): PaintedSpan[] {
      return (spans ??= p.spans.map(s => ({ ...s, source: s.source + delta })))
    },
    toPainted: (offset: number) => p.srcToPaint[hold(offset - block.start, 0, size)],
    toSource: (offset: number) => block.start + p.paintToSrc[hold(offset, 0, painted)],
  }
}

/** The projections the editor is drawing, and what they cost. */
export interface ProjectionStore {
  /** The views for one document. A block whose bytes did not change is not scanned again. */
  views: (source: string, blocks: readonly Block[], active: number) => BlockView[]
  /** How many blocks have really been scanned since the store was made. */
  readonly scans: number
}

/**
 * Keep the block projections between renders, so a keystroke costs the block it changed.
 *
 * Every keystroke used to rescan and repaint every block in the note: the inline scanner ran over
 * the whole document and React diffed every painted layer, so a long note grew slower with every
 * paragraph put into it, and a phone felt it first. What a keystroke really changes is the bytes of
 * one block and the POSITION of everything after it.
 *
 * So a projection is held under the bytes it was made from — reveal, kind, text — and a block that
 * comes back with the same three is served from the store and moved, rather than scanned again.
 * What stays in the store is always the scanner's own copy, so a move is always one step from it.
 *
 * The partition itself (`splitBlocks`) is still one pass over the document per keystroke. That pass
 * reads lines and allocates nothing per block beyond the partition; the quadratic half — rescanning
 * and redrawing the whole note — is what this removes.
 *
 * @internal Exported for `tools/md-layout.mjs`, which holds the scan count to the size of the edit.
 * `src/index.ts` does not re-export it: it is not part of the library's surface.
 */
export function createProjectionStore(): ProjectionStore {
  interface Held { at: number; projection: BlockProjection }
  let held = new Map<string, Held>()
  let scans = 0
  return {
    get scans() { return scans },
    views(source, blocks, active) {
      const next = new Map<string, Held>()
      const out = blocks.map((b, i) => {
        const last = i === blocks.length - 1
        const cut = last ? 0 : b.text.endsWith('\r\n') ? 2 : b.text.endsWith('\n') ? 1 : 0
        const inner: Block = cut === 0 ? b : { ...b, end: b.end - cut, text: b.text.slice(0, b.text.length - cut) }
        const reveal = i === active
        // The kind is one of a fixed set of names and the text goes last, so two different blocks
        // can never spell the same key. The separator is an ordinary character and NOT a control
        // byte: a raw one in a source file makes file(1) call it data, and git, grep and the repo
        // viewer stop showing it (tools/md-fidelity.mjs fails the tree for it).
        const key = `${reveal ? 'r' : 'h'}|${inner.kind}|${inner.text}`
        const found = next.get(key) ?? held.get(key)
        if (!found) {
          const projection = scanBlock(source, inner, { reveal })
          scans++
          next.set(key, { at: inner.start, projection })
          return { block: inner, outerEnd: b.end, projection, paint: projection }
        }
        if (!next.has(key)) next.set(key, found)
        return {
          block: inner,
          outerEnd: b.end,
          projection: shiftProjection(found.projection, inner.start - found.at),
          paint: found.projection,
        }
      })
      held = next
      return out
    },
  }
}

/**
 * One block, drawn — and memoised, which is the point: a keystroke redraws the block being typed
 * in, not the note.
 *
 * Every prop is block-relative or a constant, so an edit elsewhere leaves them all identical and
 * React skips this subtree. Nothing in here may read `projection.block.start` or `span.source`:
 * those are absolute, and the projection this is given is the scanner's copy, whose absolute
 * offsets belong to wherever the block was when it was scanned.
 */
const BlockPane = memo(function BlockPane({
  index, projection, live, caret, degraded, realBold, taskLabel, placeholder, preRef, onTask, children,
}: {
  index: number
  projection: BlockProjection
  live: boolean
  caret: boolean
  degraded: boolean
  realBold: boolean
  taskLabel: string
  placeholder?: string
  preRef?: Ref<HTMLPreElement>
  onTask: (blockIndex: number, lineIndex: number) => void
  children?: ReactNode
}) {
  return (
    <div className={blockClass(projection, live, caret, degraded)} data-block={index}>
      {projection.label && (
        <span className="lib-mde__band" data-orn="" aria-hidden="true">{projection.label}</span>
      )}
      {projection.kind === 'rule' && <span className="lib-mde__hr" data-orn="" aria-hidden="true" />}
      {placeholder && (
        <span className="lib-mde__placeholder" data-orn="" aria-hidden="true">{placeholder}</span>
      )}
      {/* The appended newline is load-bearing, not cosmetic: a textarea renders a trailing
          newline as an empty last line and a <pre> does not (measured, all three engines).
          It makes the writer's own trailing newline an interior break, does nothing when
          there is none, and gives an empty block its line box. It is added here rather
          than inside the painted nodes, so those still flatten to the block's bytes. */}
      <pre className="lib-mde__paint" ref={preRef} aria-hidden={live ? true : undefined}>
        {paintNodes(projection, { reveal: live, realBold, taskLabel, onTask: line => onTask(index, line) })}
        {'\n'}
      </pre>
      {children}
    </div>
  )
})

/* ------------------------------------------------------------------ the component */

/**
 * What the open dialog is collecting, and where it will write it.
 *
 * ONE state for the link and the picture, because two of them open at once is a state the writer
 * cannot be in — and because they ask the same two questions. The selection is taken when the
 * button is pressed, so the dialog may take the focus without losing the place it acts on.
 */
interface DialogFields {
  /** Which control opened it. */
  kind: 'link' | 'image'
  /** The words a link points from, or the name of a picture. */
  name: string
  /** The destination. Neither control writes anything without one. */
  url: string
  /** Where it will be written, in document offsets. */
  at: MarkdownSelection
  /**
   * The document those offsets were read off.
   *
   * Offsets name bytes, and the bytes can move while the dialog stands open. Keeping the document
   * the press was aimed at is what lets {@link dialogAim} say whether the aim still holds, move it,
   * or close the dialog rather than write into whatever now sits at those numbers.
   */
  doc: string
}

/**
 * A markdown editor with a word-processor header, which is still a plain textarea editing plain
 * markdown underneath.
 *
 * **The document is one markdown string, owned by the caller.** It is split into top-level blocks;
 * every block is painted as a `<pre>` that shows the text with its markers hidden and its
 * formatting drawn, and the block holding the caret additionally mounts a transparent `<textarea>`
 * over its own painted layer. All real editing is therefore done by a real text box, so IME,
 * mobile keyboards, native selection, spellcheck, autocorrect and paste are the browser's and not
 * a re-implementation.
 *
 * **There is no serializer, and that is the point.** An edit is found by diffing the textarea's
 * value against the block's own source slice and splicing the difference into the original bytes.
 * Text the writer did not touch is never rewritten, so "nothing is silently mangled" is a property
 * of the architecture rather than a promise about the quality of a printer. Nothing here turns a
 * DOM tree or a syntax tree back into markdown, and nothing may.
 *
 * **The caret is exact because both layers hold the same bytes.** The block under the caret is
 * painted with its markers SHOWN (dimmed, `lib-mde__mark`) rather than removed, so its painted
 * text is byte-for-byte the textarea's value; every other block has its markers taken out, so
 * ordinary reading has no gaps in it. Hiding a marker never hides a line break, so a block is the
 * same height either way and the page does not move when the caret arrives. An app that would
 * rather not show markers at all sets `--lib-mde-mark-ink: transparent`; they then keep the width
 * the textarea believes they have, which is the cost of never moving the caret.
 *
 * **Measured, not assumed.** `tools/md-metrics.mjs` measures the substrate on Chromium 149,
 * WebKit 26.5 and Firefox 151 — Gecko included, so nothing here is claimed for an engine it was
 * not measured on: textarea-versus-pre wrap parity 270/270 whole strings and 7,638/7,638 prefix
 * measurements per engine, 480/480 block-style pairs, and an advance-width delta of exactly 0.00px
 * for colour, background-colour, opacity, underline, line-through, text-shadow,
 * -webkit-text-stroke and border-bottom. Only `font-weight` moves text (0.00px in monospace, but
 * +13.9 to +23.6px in sans and +50.4px in serif over 56 characters), so inline bold is faux unless
 * the runtime probe measures no change for the font the app actually themed this with. Block-level
 * size and weight are safe because the kind class goes on BOTH layers, which is why headings can
 * be bigger. `tools/md-projection.mjs` gates the offset maps the caret rides on.
 *
 * **What it will not pretend to understand.** Tables, HTML, front matter, footnote and reference
 * definitions, definition lists and math are shown as source in a labelled band, byte-exact and
 * editable as text. Footnote references, reference-style links and every half-typed construct stay
 * literal until they are closed. There are deliberately no controls for underline, colour, size,
 * family or alignment: markdown cannot carry them, so such a button could only discard what it was
 * given — and none for a table, because a painted table needs column alignment, alignment needs
 * advance width, and the caret belongs to a textarea that has none of it.
 *
 * **The two controls that need an address ask for it.** Link and Picture each open a small panel
 * under the document — a name and an address, and an Insert button that stays off until there is an
 * address — and write the markdown from what it collected. They used to write `[text]()` and
 * `![]()` into the document and leave the caret between the parentheses, which asks the writer to
 * type an address into markdown they are looking straight at; where a theme paints the markers
 * transparent, as the app this was built for does, it asks them to type into bytes that are not on
 * the screen. What is saved when they do not is `<a href="">` and `<img src="">`. See
 * {@link linkEdit} and {@link pictureEdit}.
 *
 * **A picture is a named chip, not a picture.** `![alt](url)` paints as its alt text (or its
 * destination when it has no alt text) with the brackets hidden, so the writer reads "The tavern
 * cellar" rather than syntax. A picture cannot be a
 * real `<img>`: an inline replaced element carries an advance width the transparent textarea over
 * it does not, so a picture drawn in the text would push every glyph after it out from under the
 * caret. An app that wants a thumbnail draws it beside the editor from the same markdown.
 *
 * **When it cannot keep its promise it says so.** If a block's painted layer and its textarea ever
 * disagree about height, the editor drops that block into a named degraded state — the real text
 * of the textarea is shown, the painted layer is hidden, a notice appears and `onDegraded` fires.
 * A caret that lands in the wrong place silently is worse than one that admits it.
 *
 * **Ctrl+A marks the whole note — and this is exactly what it does and does not do.** The document
 * is one text box per block, so no native selection can span it. Ctrl+A therefore sets a MARK over
 * the whole document: it is painted as a selection, `getSelection` reports `0..value.length`, Copy
 * and Cut put the whole markdown on the clipboard, and Backspace, Delete, Enter, a printable key or
 * a paste replace the whole note — so the note can be selected and retyped, copied or cleared.
 *
 * A header button pressed while the mark is on acts on all of it — but an INLINE one (bold, italic,
 * strikethrough, code) is applied line by line rather than once around everything. A marker pair
 * wrapped around a whole note formats nothing at all, swallows the first heading's hash, and cannot
 * be pressed off again; see {@link inlineAcrossBlocks}. The mark therefore STAYS on after such a
 * command, so that pressing the button again takes the marks off. Link and Picture are refused
 * while the mark is on, and say why in a notice: a link points FROM words and a picture goes AT one
 * place, so neither has an honest reading of "all of it".
 *
 * What the mark is NOT is a range. Shift+Arrow, a drag and a double-click still select inside ONE
 * block and cannot be extended past its edge, so "select the last two paragraphs" remains a thing
 * this editor cannot do; the markdown view, which is one textarea over the whole document, can. An
 * arrow key, a click or a toolbar command drops the mark, and an IME composition started while it
 * is on edits only the block the caret is in.
 *
 * **The markdown view is a textarea, and a textarea cannot hold a carriage return.** The HTML
 * specification normalises its value to LF in every engine, so the document is converted on the way
 * in and the writer's keystroke is spliced back into the real bytes on the way out — see
 * {@link sourceText}. A view handed the raw document loses every CRLF pair on the first keystroke,
 * and reports offsets that name a different place in the document than the one the writer is
 * looking at, so a header button pressed there edits the wrong line.
 *
 * A lone carriage return as a line ending (a 1990s Mac document) is still not handled — CRLF and LF
 * are, and no command can cut a CRLF pair in half.
 *
 * Styled by `styles/mdeditor.css` (`lib-mde*`).
 */
export const MarkdownEditor = forwardRef<MarkdownEditorHandle, MarkdownEditorProps>(function MarkdownEditor({
  value, onChange, mode, defaultMode = 'rich', onModeChange, toolbar, onStateChange, placeholder,
  readOnly, autoFocus, spellCheck = true, label = 'Document', labels, taskLabel = 'Toggle task',
  pictureLabels, linkLabels, bold = 'auto', sourceHighlight, onFocusChange, onDegraded, className,
}: MarkdownEditorProps, ref) {
  const area = useRef<HTMLTextAreaElement>(null)
  const paint = useRef<HTMLPreElement>(null)
  const doc = useRef<HTMLDivElement>(null)
  const told = useRef('')
  const pending = useRef<MarkdownSelection | null>(autoFocus ? { start: 0, end: 0 } : null)
  const composing = useRef(false)
  const kind = useRef<HistoryChangeKind>('type')
  const column = useRef<number | null>(null)
  const sourceSel = useRef<MarkdownSelection>({ start: 0, end: 0 })

  const [activeIndex, setActiveIndex] = useState(0)
  const [focused, setFocused] = useState(false)
  const [ownMode, setOwnMode] = useState<MarkdownEditorMode>(defaultMode)
  const [realBold, setRealBold] = useState(false)
  const [degraded, setDegraded] = useState(false)
  // Ctrl+A marks the WHOLE note. It is a mark and not a selection because the document is many
  // text boxes: see the note on the component about what it can and cannot then do.
  const [allSelected, setAllSelected] = useState(false)
  const [marks, setMarks] = useState<MarkdownMarks>({})
  const [sourceCaret, setSourceCaret] = useState<MarkdownSelection | undefined>(undefined)
  // The link or picture dialog, and what it has collected so far. See DialogFields.
  const [dialog, setDialog] = useState<DialogFields | null>(null)
  // Why a control did nothing, where doing nothing is the honest answer. Cleared by the next press,
  // key or click: it is a reply to one press and not a state the editor sits in.
  const [refused, setRefused] = useState<string | null>(null)
  const [history, setHistory] = useState<MarkdownHistory>(() => createHistory({ source: value, selStart: 0, selEnd: 0 }))

  const view = mode ?? ownMode
  const blocks = useMemo(() => splitBlocks(value), [value])
  // The markdown view edits a textarea, and a textarea cannot hold a carriage return.
  const flat = useMemo(() => sourceText(value), [value])
  const active = Math.min(Math.max(activeIndex, 0), blocks.length - 1)

  // One store for the life of the editor. It holds the projections between renders so a keystroke
  // scans the block it changed and moves the rest; see createProjectionStore.
  const store = useRef<ProjectionStore | null>(null)
  if (!store.current) store.current = createProjectionStore()

  /**
   * Every block, ready to draw. The line break that separates one block from the next is left OUT
   * of the editable slice — it belongs to neither of the two things the reader sees, and a caret
   * on it would sit on a phantom empty row. The last block keeps its own trailing newline, because
   * nothing follows it: that empty last line is the writer's, exactly as a code editor shows it.
   */
  const views: BlockView[] = useMemo(
    () => store.current!.views(value, blocks, active),
    [value, blocks, active],
  )

  const live = views[active]
  const showBar = toolbar !== false
  const items = toolbar === false ? DEFAULT_MARKDOWN_TOOLS : (toolbar ?? DEFAULT_MARKDOWN_TOOLS)

  /** The selection in document offsets, wherever the caret is. */
  const selectionNow = (): MarkdownSelection => {
    if (view === 'source') return sourceSel.current
    // While the whole note is marked, every command acts on the whole note. That is what the mark
    // means, and it is why pressing a header button after Ctrl+A does what a word processor does.
    if (allSelected) return { start: 0, end: value.length }
    const ta = area.current
    if (!ta || !live) return { start: 0, end: 0 }
    // The painted layer hides the carriage return of a CRLF pair, so this conversion lands BETWEEN
    // the two bytes. Never hand that offset out: a splice there cuts the pair in half.
    return {
      start: outOfCrlf(value, live.projection.toSource(ta.selectionStart)),
      end: outOfCrlf(value, live.projection.toSource(ta.selectionEnd)),
    }
  }

  /** Hand a new document up, and say where the caret belongs in it. */
  const commit = (next: string, caret: MarkdownSelection | null, how: HistoryChangeKind) => {
    if (next === value && !caret) return
    kind.current = how
    if (caret) pending.current = caret
    column.current = null
    onChange(next)
  }

  // The history follows the value the caller actually accepted, so a parent that filters or
  // rejects an edit can never be undone into a document that never existed.
  useEffect(() => {
    if (value === history.present.source) return
    const sel = selectionNow()
    setHistory(record(history, { source: value, selStart: sel.start, selEnd: sel.end }, { kind: kind.current }))
  })

  // Which bold is safe depends on the family the app themed the editor with, not on anything
  // decided here, so it is measured once the text is on screen.
  useLayoutEffect(() => {
    if (bold === 'auto') setRealBold(boldIsSafe(paint.current))
    else setRealBold(bold === 'real')
  }, [bold, view])

  // Put the caret where the last edit, click or crossing asked for it, in document offsets — the
  // block that holds it may have changed, and may not even have existed before the edit.
  useLayoutEffect(() => {
    const want = pending.current
    if (!want || view === 'source' || composing.current) return
    const i = blockAt(blocks, want.start)
    if (i !== active) { setActiveIndex(i); return }
    pending.current = null
    const ta = area.current
    const p = views[i]?.projection
    if (!ta || !p) return
    const from = Math.max(0, Math.min(p.toPainted(want.start), ta.value.length))
    const to = Math.max(0, Math.min(p.toPainted(want.end), ta.value.length))
    if (document.activeElement !== ta) ta.focus({ preventScroll: true })
    if (ta.selectionStart !== from || ta.selectionEnd !== to) ta.setSelectionRange(from, to)
    refreshMarks()
    revealCaret()
  })

  // Failing visibly beats failing silently: if the two layers ever disagree about how tall the
  // block is, the caret is no longer where it looks, so show the text instead of the painting.
  useLayoutEffect(() => {
    const ta = area.current
    const pre = paint.current
    const bad = !!ta && !!pre && view === 'rich' && Math.abs(ta.scrollHeight - pre.scrollHeight) > 2
    if (bad !== degraded) {
      setDegraded(bad)
      onDegraded?.(bad)
    }
  })

  // A document that goes read-only under an open dialog must not leave it standing, the same way
  // the header closes its style menu.
  useEffect(() => { if (readOnly) setDialog(null) }, [readOnly])

  // AND A DOCUMENT THAT MOVES UNDER ONE must not leave it aimed at bytes that have gone. The dialog
  // froze its offsets when the button was pressed, and nothing here watched the document after
  // that: a new value from the caller, an undo, an edit from anywhere else, and Insert wrote into
  // whatever had arrived at those numbers. The aim is re-measured instead, and a dialog that can no
  // longer land where it was aimed closes and says so rather than writing somewhere else.
  useEffect(() => {
    if (!dialog || dialog.doc === value) return
    const at = dialogAim(dialog.doc, value, dialog.at)
    if (at) { setDialog({ ...dialog, at, doc: value }); return }
    setDialog(null)
    setRefused('The document changed while that was open, so nothing was written. ' +
      'Put the caret where it belongs and press the button again.')
  })

  const refreshMarks = () => {
    const ta = area.current
    if (view === 'source' || !ta || !live) { setMarks({}); return }
    setMarks(marksAt(live.projection, live.block.kind, ta.selectionStart))
  }

  /**
   * Bring the caret into view, in every scroller it sits inside and then in the page.
   *
   * The caret is placed with `focus({ preventScroll: true })`, because letting the engine scroll
   * would drag the whole block into view and throw the page about. Nothing then scrolled at all,
   * so a caret that crossed a block boundary could land off screen and stay there. Each scroller
   * moves as little as it can, and only while the caret is really outside it — so this does
   * nothing at all on the ordinary keystroke, which is most of them.
   */
  const revealCaret = () => {
    const pre = paint.current
    const ta = area.current
    if (!pre || !ta || typeof window === 'undefined') return
    const line = parseFloat(window.getComputedStyle(pre).lineHeight) || 16
    // Measured again after every scroll: moving one scroller moves the caret in the next one.
    const where = () => {
      const at = pointOfOffset(pre, ta.selectionStart)
      if (at) return at
      const box = pre.getBoundingClientRect()
      return { x: box.left, top: box.top, bottom: box.bottom }
    }
    for (let el = pre.parentElement; el; el = el.parentElement) {
      if (!scrolls(el)) continue
      const box = el.getBoundingClientRect()
      const at = where()
      const shift = scrollShift(at.top, at.bottom, box.top, box.bottom, line / 2)
      if (shift !== 0) el.scrollTop += shift
    }
    const at = where()
    const shift = scrollShift(at.top, at.bottom, 0, window.innerHeight, line / 2)
    if (shift !== 0) window.scrollBy(0, shift)
  }

  useEffect(() => {
    if (!onStateChange) return
    // The selection is read from the DOM, so this has to look after every render that could have
    // moved it — but it only reports when something really changed, so an app that sets state from
    // it cannot drive a loop.
    const state: MarkdownEditorState = {
      marks, mode: view, canUndo: canUndo(history), canRedo: canRedo(history), selection: selectionNow(),
    }
    const key = JSON.stringify(state)
    if (told.current === key) return
    told.current = key
    onStateChange(state)
  })

  const setMode = (next: MarkdownEditorMode) => {
    const sel = selectionNow()
    // The marks describe where the caret was in the PAINTED view. The markdown view sends none of
    // its own (it is raw text, and the editor says so by reporting an empty set), so leaving the
    // old ones standing left the header lit by the last rich-view caret position: Bold pressed on
    // in a heading the writer had since left, a style menu naming a block that is no longer under
    // the caret. They belong to the view that produced them.
    setMarks({})
    if (next === 'source') setSourceCaret({ start: sel.start, end: sel.end })
    else pending.current = { start: sourceSel.current.start, end: sourceSel.current.end }
    if (mode === undefined) setOwnMode(next)
    onModeChange?.(next)
  }

  /* ---------------------------------------------------------------- editing */

  /**
   * Every keystroke arrives here. The block's new text is diffed against its old text and only the
   * part that really changed is spliced into the document — never a rebuild of the block, and
   * never of anything around it.
   */
  const onAreaChange = (next: string) => {
    if (!live || readOnly) return
    // Anything that reached the text box edits one block, so the whole-note mark is over. An IME
    // composition started over the mark arrives here: the block is edited, which is the limit.
    setAllSelected(false)
    const p = live.projection
    // What the text box REALLY holds, which is not always what it was given: see asTextarea.
    const old = asTextarea(p.text)
    if (next === old) return

    let head = 0
    const most = Math.min(old.length, next.length)
    while (head < most && old[head] === next[head]) head++
    let tail = 0
    while (tail < most - head && old[old.length - 1 - tail] === next[next.length - 1 - tail]) tail++
    const inserted = next.slice(head, next.length - tail)

    const from = sourceEdge(p, head)
    const to = sourceEdge(p, old.length - tail)
    const doc = value.slice(0, from) + inserted + value.slice(to)
    const caret = from + inserted.length
    commit(doc, { start: caret, end: caret }, composing.current ? 'compose' : 'type')
  }

  /**
   * Every keystroke in the markdown view, which is one textarea over the whole document.
   *
   * It is diffed and spliced exactly as a block is, and for one reason: the textarea does not hold
   * the document. It holds {@link SourceText}, the document with the carriage return of every CRLF
   * pair taken out, because the HTML specification says a textarea's value is normalised to LF.
   * Handing the raw value up instead destroyed every pair in the document on the first keystroke.
   *
   * The bytes the writer typed are written as they came, with one exception that is not a rewrite
   * but the only way to type the character at all: a textarea cannot produce a carriage return, so
   * a new line break in a CRLF document is written as a CRLF. That is the rule `breakAt` in
   * `markdown/commands.ts` already writes rules and fences with — one document, one line ending.
   */
  const onSourceChange = (next: string) => {
    if (readOnly) return
    // As above: the box normalises a lone carriage return to LF, so that is what it is diffed
    // against. Diffing the raw bytes made the first keystroke rewrite the rest of the document.
    const old = asTextarea(flat.text)
    if (next === old) return
    let head = 0
    const most = Math.min(old.length, next.length)
    while (head < most && old[head] === next[head]) head++
    let tail = 0
    while (tail < most - head && old[old.length - 1 - tail] === next[next.length - 1 - tail]) tail++
    const typed = next.slice(head, next.length - tail)
    const written = flat.crlf ? typed.replace(/\n/g, '\r\n') : typed
    const from = flat.toDoc(head)
    const to = flat.toDoc(old.length - tail)
    const caret = from + written.length
    // The caret is not pushed back into the textarea: the value it is about to be given back is
    // the one it already holds, so the browser's own caret is already in the right place. What has
    // to be kept up to date is the offset the toolbar reads, which is in DOCUMENT bytes.
    sourceSel.current = { start: caret, end: caret }
    kind.current = 'type'
    onChange(value.slice(0, from) + written + value.slice(to))
  }

  /** Run a toolbar control. The same commands drive both views, so the header stays live in either. */
  const run = (id: MarkdownToolId) => {
    if (id === 'divider') return
    setRefused(null)
    // A command below still acts on the whole note while the mark is on: `allSelected` is read from
    // this render's closure, which React does not change under a running handler. These three are
    // not commands and drop it outright; the rest decide at the end, because an inline command that
    // really did act on the whole note has to leave the mark standing — see there.
    if (id === 'source' || id === 'undo' || id === 'redo') setAllSelected(false)
    if (id === 'source') { setMode(view === 'source' ? 'rich' : 'source'); return }
    if (id === 'undo') {
      const next = undoHistory(history)
      if (next === history) return
      setHistory(next)
      pending.current = { start: next.present.selStart, end: next.present.selEnd }
      if (view === 'source') setSourceCaret({ start: next.present.selStart, end: next.present.selEnd })
      kind.current = 'command'
      onChange(next.present.source)
      return
    }
    if (id === 'redo') {
      const next = redoHistory(history)
      if (next === history) return
      setHistory(next)
      pending.current = { start: next.present.selStart, end: next.present.selEnd }
      if (view === 'source') setSourceCaret({ start: next.present.selStart, end: next.present.selEnd })
      kind.current = 'command'
      onChange(next.present.source)
      return
    }
    if (readOnly) return
    const sel = selectionNow()
    // Does this selection reach into more than one block? The last byte it really holds decides,
    // so a selection that merely stops at the start of the next block is not "two blocks" — the
    // same reading `lineRange` gives a drag that ran one line long.
    const lastByte = sel.end > sel.start ? sel.end - 1 : sel.end
    const wide = blockAt(blocks, sel.start) !== blockAt(blocks, lastByte)
    const mark = INLINE_STYLE[id]
    const inline = mark ? EDITS[id] : undefined

    if (wide && (id === 'link' || id === 'image')) {
      // Neither can be honestly applied to a range that covers blocks: a link points FROM words,
      // and a picture goes AT one place. Saying so beats writing a marker that formats nothing.
      setRefused(id === 'link'
        ? 'Select the words the link points from: this selection covers more than one block.'
        : 'Put the caret where the picture goes: this selection covers more than one block.')
      return
    }
    // A DIALOG, NOT AN EDIT, for both controls that need an address. `![]()` and `[text]()` written
    // into the document are not a picture and not a link: they are syntax, which the painted view
    // shows literally — and in an app that paints its markers transparent it shows them as nothing
    // at all, so the writer types an address into bytes that are not on the screen, or types none
    // and the saved page carries an anchor that goes nowhere. See pictureEdit and linkEdit.
    //
    // Link with the caret ALREADY INSIDE a link is the exception: there the lit button means
    // "unlink", which needs nothing typed, and it falls through to the commands below.
    if (id === 'image' || (id === 'link' && !marks.link)) {
      const chosen = value.slice(sel.start, sel.end).trim()
      const urlish = URLISH.test(chosen)
      setDialog({
        kind: id === 'image' ? 'image' : 'link',
        name: urlish ? '' : chosen,
        url: urlish ? chosen : '',
        at: sel,
        doc: value,
      })
      return
    }

    // One pair, or one pair per line? See isPerLine: the old test asked whether the selection
    // spanned BLOCKS, which a note that is one block long never does. Written out rather than
    // folded into one expression: a condition derived from `inline` makes the compiler narrow
    // `inline` itself, and the check beside it then reads as a function that is always defined.
    let edit: MarkdownEdit | undefined
    let perLine = false
    if (inline && mark) {
      perLine = isPerLine(value, sel.start, sel.end)
      edit = perLine
        ? inlineAcrossBlocks(value, sel.start, sel.end, inline, mark)
        : inline(value, sel.start, sel.end)
    } else if (id === 'link') {
      // Only the unlink direction arrives here; writing one opens the dialog above.
      edit = removeLink(value, sel.start, sel.end)
    } else {
      edit = EDITS[id]?.(value, sel.start, sel.end)
    }
    if (!edit) return
    // The mark stays on ONLY where the edit really acted on the whole of it, so that the same
    // button pressed again takes the marks off again — which is the half of "it toggles" that a
    // whole-note command has to keep. Where it stays on, the caret is left where it was: the mark
    // is what is painted, and pulling the caret to the top would scroll the writer away from the
    // words they were reading.
    const keep = perLine && allSelected
    if (!keep) setAllSelected(false)
    if (view === 'source') setSourceCaret({ start: edit.selStart, end: edit.selEnd })
    commit(edit.source, keep ? null : { start: edit.selStart, end: edit.selEnd }, 'command')
  }

  /* ---------------------------------------------------------------- the link and picture dialogs */

  /** The words the open dialog shows. */
  const dialogText = dialog?.kind === 'link'
    ? {
      title: linkLabels?.title ?? 'Link',
      name: linkLabels?.text ?? 'Text',
      address: linkLabels?.address ?? 'Address',
      insert: linkLabels?.insert ?? 'Insert',
      cancel: linkLabels?.cancel ?? 'Cancel',
    }
    : {
      title: pictureLabels?.title ?? 'Picture',
      name: pictureLabels?.name ?? 'Name',
      address: pictureLabels?.address ?? 'Address',
      insert: pictureLabels?.insert ?? 'Insert',
      cancel: pictureLabels?.cancel ?? 'Cancel',
    }

  /**
   * What the open dialog would write, or null while it holds no address.
   *
   * The Insert button reads this to decide whether it can be pressed and again to write, so what a
   * live button does and whether it is live cannot drift apart.
   */
  const dialogEdit = (fields: DialogFields): MarkdownEdit | null => {
    // Where it lands in the document as it stands, which is not always where it was aimed.
    const at = fields.doc === value ? fields.at : dialogAim(fields.doc, value, fields.at)
    if (!at) return null
    return fields.kind === 'link'
      ? linkEdit(value, at, { text: fields.name, url: fields.url })
      : pictureEdit(value, at, { alt: fields.name, url: fields.url })
  }

  /** Close the dialog without writing, and give the caret back to the document. */
  const closeDialog = () => {
    setDialog(null)
    if (view === 'rich') area.current?.focus()
  }

  /** Write what the dialog collected, at the place it is aimed at now. */
  const insertFromDialog = () => {
    if (!dialog) return
    const edit = dialogEdit(dialog)
    // Null here is an aim that no longer fits as well as an address that is missing; the effect
    // above closes the dialog in the first case, and the Insert button is off in both.
    if (!edit) return
    // THE CARET GOES AFTER WHAT WAS WRITTEN, COLLAPSED. The edit's own selection holds the name,
    // which is right for a press on chosen words and wrong after a dialog: the writer typed that
    // name into a field a moment ago, so holding it selected makes their next keystroke delete it
    // and their next Enter cut the link in half. See caretAfterInsert.
    const caret = caretAfterInsert(value, edit)
    setDialog(null)
    if (view === 'source') setSourceCaret(caret)
    commit(edit.source, caret, 'command')
  }

  const onDialogKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); insertFromDialog() }
    else if (e.key === 'Escape') { e.preventDefault(); closeDialog() }
  }

  /** Move the caret into the block on the given side, keeping the column it left. */
  const cross = (dir: -1 | 1, x: number | null) => {
    const i = active + dir
    if (i < 0 || i >= views.length) return
    const target = views[i]
    const pre = doc.current?.querySelector<HTMLElement>(`[data-block="${i}"] .lib-mde__paint`)
    let at = dir === -1 ? target.block.end : target.block.start
    if (x !== null && pre) {
      const box = pre.getBoundingClientRect()
      const step = parseFloat(window.getComputedStyle(pre).lineHeight) || 16
      const y = dir === -1 ? box.bottom - step / 2 : box.top + step / 2
      at = target.projection.toSource(offsetFromPoint(pre, x, y))
    }
    pending.current = { start: at, end: at }
    setActiveIndex(i)
  }

  /** Delete the line break between this block and the one before it, which joins them. */
  const joinBack = () => {
    if (!live || live.block.start === 0) return
    const cutTo = live.block.start
    const cutFrom = value.slice(cutTo - 2, cutTo) === '\r\n' ? cutTo - 2 : cutTo - 1
    commit(value.slice(0, cutFrom) + value.slice(cutTo), { start: cutFrom, end: cutFrom }, 'type')
  }

  /** Delete the line break after this block, which pulls the next one up into it. */
  const joinForward = () => {
    if (!live || live.outerEnd >= value.length) return
    const at = live.block.end
    const cutTo = value.slice(at, at + 2) === '\r\n' ? at + 2 : at + 1
    commit(value.slice(0, at) + value.slice(cutTo), { start: at, end: at }, 'type')
  }

  /** Replace the whole document, which is what typing over the whole-note mark means. */
  const replaceAll = (text: string) => {
    setAllSelected(false)
    commit(text, { start: text.length, end: text.length }, 'command')
  }

  /**
   * What a key press means while the whole note is marked. Returns true when it dealt with it.
   *
   * Copy and cut are deliberately NOT handled here: the clipboard events do those, and an engine
   * only raises them while a real selection exists — which is why marking the note also selects
   * the live block's own text.
   */
  const keyOverAll = (e: ReactKeyboardEvent<HTMLTextAreaElement>, mod: boolean): boolean => {
    const key = e.key
    if (mod) return false
    if (key === 'Backspace' || key === 'Delete' || key === 'Enter' || key.length === 1) {
      e.preventDefault()
      if (!readOnly) replaceAll(key.length === 1 ? key : key === 'Enter' ? '\n' : '')
      return true
    }
    // An arrow, Escape, Tab: the writer is moving on, so the mark is over. A bare modifier is not.
    if (key !== 'Shift' && key !== 'Control' && key !== 'Meta' && key !== 'Alt') setAllSelected(false)
    return false
  }

  const onKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    const ta = e.currentTarget
    if (e.nativeEvent.isComposing) return
    if (refused !== null) setRefused(null)
    const mod = e.metaKey || e.ctrlKey

    if (mod && !e.altKey) {
      const key = e.key.toLowerCase()
      if (key === 'z') { e.preventDefault(); run(e.shiftKey ? 'redo' : 'undo'); return }
      if (key === 'y') { e.preventDefault(); run('redo'); return }
      const shortcut: Partial<Record<string, MarkdownToolId>> = { b: 'bold', i: 'italic', k: 'link' }
      const id = shortcut[key]
      if (id) {
        e.preventDefault()
        // The same test the header's own buttons are drawn from, so a shortcut can never write
        // what the button beside it refuses to write. These three went straight to run(), so
        // Ctrl+B spliced `**` into the middle of a table, into front matter and into an HTML
        // block — the three places shown byte for byte precisely BECAUSE nothing may rewrite
        // them — while the Bold button above was correctly disabled and dark.
        if (markdownToolDisabled(id, { marks, disabled: readOnly })) {
          setRefused('This block is shown as markdown, exactly as it is written, so the header cannot change it.')
          return
        }
        run(id)
        return
      }
    }
    if (view === 'source') return

    if (allSelected && keyOverAll(e, mod)) return

    if (mod && !e.altKey && e.key.toLowerCase() === 'a') {
      e.preventDefault()
      // The document is many text boxes, so the engine's own select-all can only reach the block
      // holding the caret. Mark the whole note instead, and select this block's text as well so
      // the engine still raises copy and cut events for it.
      ta.setSelectionRange(0, ta.value.length)
      setAllSelected(true)
      return
    }

    if (mod && e.key === 'Enter') {
      // The painted checkbox belongs to the blocks being read; the block being edited shows its
      // markers instead and has no checkbox to press, so this is how the caret's item is ticked.
      if (readOnly) return
      const sel = selectionNow()
      const edit = toggleTaskChecked(value, sel.start)
      if (edit.source !== value) { e.preventDefault(); commit(edit.source, null, 'command') }
      return
    }

    if (!readOnly && e.key === 'Enter' && !e.shiftKey && !mod && !e.altKey) {
      // Enter continues the list or the quote, and ends it on an empty item. Shift+Enter is left
      // alone: that is the soft line break inside the item.
      const sel = selectionNow()
      const edit = continueList(value, sel.start, sel.end)
      if (edit) {
        e.preventDefault()
        commit(edit.source, { start: edit.selStart, end: edit.selEnd }, 'type')
        return
      }
      // The end of a title that ends the note: there is no block after it for the caret to land
      // in, so it would stay in the heading. See headingExit.
      const exit = headingExit(value, sel)
      if (exit) {
        e.preventDefault()
        commit(exit.source, { start: exit.selStart, end: exit.selEnd }, 'type')
        return
      }
    }

    const at = ta.selectionStart
    const collapsed = at === ta.selectionEnd
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') column.current = null

    if (!readOnly && e.key === 'Backspace' && collapsed && at === 0) {
      if (!live || live.block.start === 0) return
      e.preventDefault()
      joinBack()
      return
    }
    if (!readOnly && e.key === 'Delete' && collapsed && at === ta.value.length) {
      if (!live || live.outerEnd >= value.length) return
      e.preventDefault()
      joinForward()
      return
    }
    if (e.key === 'ArrowLeft' && collapsed && at === 0) { e.preventDefault(); cross(-1, null); return }
    if (e.key === 'ArrowRight' && collapsed && at === ta.value.length) { e.preventDefault(); cross(1, null); return }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const dir = e.key === 'ArrowUp' ? -1 : 1
      // The column is measured on the painted layer, which holds the same bytes as this textarea
      // and is laid out identically — so it is the caret's own x, not an estimate of it.
      const pre = paint.current
      const spot = pre ? pointOfOffset(pre, at) : null
      if (column.current === null && spot) column.current = spot.x
      const x = column.current
      const before = ta.selectionStart
      // Let the browser move inside the block first; if the caret did not move it was already on
      // the first or last visual row, and the press means "leave this block".
      requestAnimationFrame(() => {
        if (area.current !== ta || ta.selectionStart !== before) return
        cross(dir, x)
      })
    }
  }

  /** Put the whole note on the clipboard while it is marked; the engine would copy one block. */
  const onCopy = (e: ReactClipboardEvent<HTMLDivElement>) => {
    if (!allSelected || view === 'source') return
    e.preventDefault()
    e.clipboardData.setData('text/plain', value)
  }

  const onCut = (e: ReactClipboardEvent<HTMLDivElement>) => {
    if (!allSelected || view === 'source') return
    e.preventDefault()
    e.clipboardData.setData('text/plain', value)
    if (readOnly) setAllSelected(false)
    else replaceAll('')
  }

  const onPaste = (e: ReactClipboardEvent<HTMLDivElement>) => {
    if (!allSelected || view === 'source' || readOnly) return
    e.preventDefault()
    replaceAll(e.clipboardData.getData('text/plain'))
  }

  const onDocMouseDown = (e: ReactMouseEvent<HTMLDivElement>) => {
    setAllSelected(false)
    setRefused(null)
    const target = e.target as HTMLElement
    if (target.closest('[data-orn]')) return
    const el = target.closest('[data-block]') as HTMLElement | null
    if (!el) return
    const i = Number(el.dataset.block)
    if (!Number.isInteger(i) || i === active) return
    const pre = el.querySelector<HTMLElement>('.lib-mde__paint')
    if (!pre) return
    e.preventDefault()
    const at = views[i].projection.toSource(offsetFromPoint(pre, e.clientX, e.clientY))
    pending.current = { start: at, end: at }
    setActiveIndex(i)
  }

  /** Tick a task item from a click on its painted checkbox. */
  const onTask = (blockIndex: number, lineIndex: number) => {
    if (readOnly) return
    const p = views[blockIndex].projection
    const line = p.lines[lineIndex]
    if (!line) return
    const edit = toggleTaskChecked(value, p.toSource(line.start))
    if (edit.source === value) return
    commit(edit.source, null, 'command')
  }

  // A handler with an identity that never changes, so a block that did not change keeps every one
  // of its props and React can skip it. The ref always holds this render's handler.
  const taskNow = useRef(onTask)
  taskNow.current = onTask
  const onTaskStable = useCallback((b: number, l: number) => { taskNow.current(b, l) }, [])

  const setFocus = (next: boolean) => { setFocused(next); onFocusChange?.(next) }

  useImperativeHandle(ref, (): MarkdownEditorHandle => ({
    run,
    focus: () => area.current?.focus(),
    getSelection: selectionNow,
    setSelection: (start, end = start) => {
      pending.current = { start, end }
      if (view === 'source') setSourceCaret({ start, end })
      else setActiveIndex(blockAt(blocks, start))
    },
  }))

  const root = [
    'lib-mde',
    view === 'source' ? 'lib-mde--source' : 'lib-mde--rich',
    degraded ? 'is-degraded' : null,
    readOnly ? 'is-readonly' : null,
    allSelected && view === 'rich' ? 'is-all-selected' : null,
    className,
  ].filter(Boolean).join(' ')

  return (
    <div className={root} onCopy={onCopy} onCut={onCut} onPaste={onPaste}>
      {showBar && (
        <MarkdownToolbar
          items={items}
          marks={marks}
          mode={view}
          canUndo={canUndo(history)}
          canRedo={canRedo(history)}
          disabled={readOnly}
          onCommand={run}
          labels={labels}
        />
      )}

      {view === 'source' ? (
        <div className="lib-mde__doc lib-mde__doc--source">
          <CodeEditor
            value={asTextarea(flat.text)}
            onChange={onSourceChange}
            language="markdown"
            highlight={sourceHighlight}
            // In and out of textarea offsets at this one boundary. Everything inside this component
            // — the caret it remembers, what the toolbar acts on, what `onStateChange` reports —
            // is in document bytes, which is the only thing a command may be given.
            selection={sourceCaret && { start: flat.toText(sourceCaret.start), end: flat.toText(sourceCaret.end) }}
            onSelectionChange={(start, end) => {
              sourceSel.current = { start: flat.toDoc(start), end: flat.toDoc(end) }
            }}
            readOnly={readOnly}
            label={label}
            className="lib-mde__source"
          />
        </div>
      ) : (
        <div className="lib-mde__doc" ref={doc} onMouseDown={onDocMouseDown}>
          {views.map((v, i) => {
            const isLive = i === active
            return (
              <BlockPane
                key={i}
                index={i}
                // The scanner's own copy, not the moved one: its identity holds while the block's
                // bytes do, which is what lets an unchanged block be skipped.
                projection={v.paint}
                live={isLive}
                caret={isLive && focused}
                degraded={isLive && degraded}
                realBold={realBold}
                taskLabel={taskLabel}
                placeholder={i === 0 && value === '' ? placeholder : undefined}
                preRef={isLive ? paint : undefined}
                onTask={onTaskStable}
              >
                {isLive && (
                  <textarea
                    ref={area}
                    className="lib-mde__area"
                    value={asTextarea(v.projection.text)}
                    aria-label={label}
                    readOnly={readOnly}
                    spellCheck={spellCheck}
                    wrap="soft"
                    onChange={e => onAreaChange(e.target.value)}
                    onKeyDown={onKeyDown}
                    onSelect={refreshMarks}
                    onCompositionStart={() => { composing.current = true }}
                    onCompositionEnd={() => {
                      composing.current = false
                      setHistory(endCompose(history))
                    }}
                    onFocus={() => setFocus(true)}
                    onBlur={() => setFocus(false)}
                  />
                )}
              </BlockPane>
            )
          })}
        </div>
      )}

      {dialog && (
        // Not a modal: it is a panel under the document, so nothing is trapped and the writer can
        // still read the words the link or the picture is going next to. It is outside
        // .lib-mde__doc, so it cannot add advance width to any painted line (rule 2 of the
        // stylesheet's contract).
        <div className="lib-mde__dialog" role="group" aria-label={dialogText.title}>
          <label className="lib-mde__field">
            <span className="lib-mde__field-name">{dialogText.name}</span>
            <input
              className="lib-mde__input"
              value={dialog.name}
              // The FIRST EMPTY field takes the focus, which is the one the writer opened this to
              // fill in: pressing Link over selected words means "this text, now the address",
              // and pressing Picture with nothing selected means "name it first".
              autoFocus={dialog.name === ''}
              onChange={e => setDialog(d => (d ? { ...d, name: e.target.value } : d))}
              onKeyDown={onDialogKey}
            />
          </label>
          <label className="lib-mde__field">
            <span className="lib-mde__field-name">{dialogText.address}</span>
            <input
              className="lib-mde__input"
              value={dialog.url}
              autoFocus={dialog.name !== ''}
              inputMode="url"
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              onChange={e => setDialog(d => (d ? { ...d, url: e.target.value } : d))}
              onKeyDown={onDialogKey}
            />
          </label>
          <div className="lib-mde__dialog-row">
            <button type="button" className="lib-mde__btn" onClick={closeDialog}>{dialogText.cancel}</button>
            <button
              type="button"
              className="lib-mde__btn is-primary"
              // Off exactly while there is nothing to write: `![]()` is not a picture and `[text]()`
              // is not a link.
              disabled={!dialogEdit(dialog)}
              onClick={insertFromDialog}
            >
              {dialogText.insert}
            </button>
          </div>
        </div>
      )}

      {refused && <p className="lib-mde__notice" role="status">{refused}</p>}

      {degraded && (
        <p className="lib-mde__notice" role="status">
          This block is shown as plain markdown: its painted layer and its text box disagree about
          how tall it is, so the caret would not land where it looks.
        </p>
      )}
    </div>
  )
})
