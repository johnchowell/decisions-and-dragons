import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, Ref } from 'react'
import { Icon, type IconName } from './Icon'
import type { HeadingLevel } from './markdown/commands'

/**
 * A block style the header can set: ordinary text, or one of the six heading levels.
 *
 * These are the entries of the style menu, and they are ordinary control ids as well — an app that
 * would rather draw seven buttons than open a menu can list them in `items` instead.
 */
export type MarkdownStyleId = 'paragraph' | 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6'

/**
 * One control in the header.
 *
 * `divider` draws a separator and takes no focus. `style` is the block-style menu: it is the only
 * control that opens something instead of editing, and it reports the {@link MarkdownStyleId} the
 * writer picked rather than its own id. `source` switches between the painted view and the
 * markdown itself.
 *
 * There is deliberately no control for underline, colour, size, family or alignment: markdown
 * cannot carry them, so a button for them could only discard what it was given.
 *
 * **There is no table control either, and that is a decision rather than an omission.** A painted
 * table has to line its cells up in columns, and the only properties that can align a column are
 * ones that change advance width — the editor lays a transparent `<textarea>` over the painted
 * text, so anything that moves a glyph without moving the caret with it puts the caret in the
 * wrong place. The button this replaces inserted `| Column | Column |` and left the writer to
 * repair the pipes by hand, which is the header inserting syntax — the one thing it may not do.
 * Tables remain a raw-source construct, like HTML and front matter: shown byte-exact in a labelled
 * band and edited as text (see the `table` block kind in `markdown/blocks.ts`).
 */
export type MarkdownToolId =
  | MarkdownStyleId
  | 'style'
  | 'bold' | 'italic' | 'strike' | 'code'
  | 'link' | 'image'
  | 'bullet' | 'ordered' | 'task' | 'quote'
  | 'fence' | 'rule'
  | 'undo' | 'redo'
  | 'source'
  | 'divider'

/**
 * Which formats are live where the caret is, so the header can light its buttons.
 *
 * Read off the painted runs the caret sits in and the kind of its block — never off a parse of the
 * whole document, and never off editor state that could disagree with the bytes.
 */
export interface MarkdownMarks {
  /** The caret is inside `**bold**`. */
  bold?: boolean
  /** The caret is inside `*italic*`. */
  italic?: boolean
  /** The caret is inside `~~strike~~`. */
  strike?: boolean
  /**
   * The caret is inside a `` `code` `` span.
   *
   * NOT a fenced or indented code block — that is {@link MarkdownMarks.fence}, and the two are
   * deliberately separate. The inline-code control writes a backtick pair, which inside a code
   * block would splice backticks into the writer's program, so inside one it is off — along with
   * every other control that writes markdown, the code-block control included. See
   * {@link markdownToolDisabled}.
   */
  code?: boolean
  /** The caret is inside a link, so the link button unlinks instead of inserting. */
  link?: boolean
  /** The caret is inside the name of an image. */
  image?: boolean
  /**
   * The heading level of the caret's LINE, 1 to 6; absent when that line carries none.
   *
   * THE LINE AND NOT THE BLOCK, and the two really differ. A heading BLOCK is one line plus its
   * line break, so the caret can stand after that break — on the empty line a writer makes by
   * pressing Enter at the end of a title — and "Heading 1" there is a lie about a line that is
   * already a paragraph. Reading the line is also the only way a heading written INSIDE a quote or
   * a list item can report itself at all, because the block's kind there is `quote` or `list` while
   * the line is one this editor deliberately paints AS a heading.
   *
   * Measured against the shipped editor rather than described: a caret at the end of `> ## Title`
   * arrives here as `{heading: 2, quote: true}`, and one at the end of `- # deep` as
   * `{heading: 1, list: 'bullet'}`. This entry said "the caret's block" while `scan.ts` set it per
   * line and `marksAt` read the line — one mark documented two ways by two files, which is how the
   * note on {@link markdownStyleChoice} came to explain a behaviour the scanner no longer has.
   */
  heading?: HeadingLevel
  /** The list family of the caret's line; absent when it is not a list item. */
  list?: 'bullet' | 'ordered' | 'task'
  /** The caret is in a block quote. */
  quote?: boolean
  /**
   * The caret is in a code block — one written with fence lines, or one written as an indent.
   *
   * ONE BIT FOR BOTH SPELLINGS, and that is the whole of what the header is told about code.
   * `marksAt` in `MarkdownEditor.tsx` sets it for a `fence` block and for an `indented-code` block
   * alike; measured, a caret in the code line of `` ```\nlet x = 1\n``` `` and of `    let x = 1`
   * both send `{fence: true}` and nothing else. So the header treats a code block as code whichever
   * way it is spelled and never claims to know which — see {@link markdownToolDisabled}.
   *
   * THERE IS NO `indentedCode` FIELD, and its absence is a decision rather than an omission. One
   * stood here, declared and documented at length, and NOTHING ever set it and NOTHING ever read
   * it: a rule written in this file about a mark the editor does not send, which is how a defect
   * reported fixed against it came to be measured against a state the component cannot produce. A
   * field no file writes and no file reads is not harmless — it is a fourth file's worth of
   * instructions for a rule that does not exist. Telling the two spellings apart (so the code-block
   * control could turn a FENCE off from inside one) means teaching `marksAt` to say which spelling
   * the caret is in AND adding the rule here that reads it, in one wave, with a `tools/md-layout.mjs`
   * row driven by the editor's real output. Until all three land together, neither exists.
   *
   * KNOWN LIMIT, MEASURED: this arrives for a TOP-LEVEL code block only. A fence or a four-space
   * indent nested inside a list item or a quote is not a block of its own to `splitBlocks`, so the
   * kind `marksAt` is handed is `list` or `quote` and this bit is absent — see the nested rows in
   * `tools/md-layout.mjs`, which press every control the header leaves live there and pin, exactly,
   * the ones that do nothing at all.
   */
  fence?: boolean
  /** The caret is in a block shown as raw source (a table, HTML, front matter, math, …). */
  raw?: boolean
}

/** Props for {@link MarkdownToolbar}. */
export interface MarkdownToolbarProps {
  /** The controls to draw, in order. Defaults to {@link DEFAULT_MARKDOWN_TOOLS}. */
  items?: MarkdownToolId[]
  /** What is live at the caret; drives `aria-pressed` and the style menu's current entry. */
  marks?: MarkdownMarks
  /** Which view the writer is in. The `source` button is pressed in `'source'`. */
  mode?: 'rich' | 'source'
  /** Whether there is anything to undo; the undo button is disabled when false. */
  canUndo?: boolean
  /** Whether there is anything to redo; the redo button is disabled when false. */
  canRedo?: boolean
  /** Disable every control except the markdown switch (a read-only document can still be read as markdown). */
  disabled?: boolean
  /** Called with the pressed control's id. `divider` and `style` are never sent. */
  onCommand: (id: MarkdownToolId) => void
  /** Accessible names and tooltips, keyed by id, for translation. */
  labels?: Partial<Record<MarkdownToolId, string>>
  /**
   * What the header says when the caret's band refuses the writing controls, for translation.
   *
   * Two short words, drawn in the strip beside the dark controls: `code` for a code block and `raw`
   * for a block shown as source. Defaults to `'Code block'` and `'Source'`. The longer sentence on
   * each one's tooltip is translated with {@link MarkdownToolbarProps.reasonTitles}.
   */
  reasons?: Partial<Record<MarkdownRefusal, string>>
  /** The tooltip on that word: a whole sentence saying why nothing can be pressed. */
  reasonTitles?: Partial<Record<MarkdownRefusal, string>>
  /** Accessible name of the toolbar itself. Default `'Formatting'`. */
  label?: string
  /** Extra classes for the root element. */
  className?: string
}

/** Icon and default name for every control. */
const TOOLS: Record<Exclude<MarkdownToolId, 'divider'>, { icon: IconName; title: string }> = {
  style: { icon: 'heading', title: 'Text style' },
  paragraph: { icon: 'paragraph', title: 'Normal text' },
  h1: { icon: 'heading1', title: 'Heading 1' },
  h2: { icon: 'heading2', title: 'Heading 2' },
  h3: { icon: 'heading3', title: 'Heading 3' },
  // 4 to 6 take the generic heading icon: they are menu entries first, and no app has yet wanted
  // a button for them. An app that does can still name and place them.
  h4: { icon: 'heading', title: 'Heading 4' },
  h5: { icon: 'heading', title: 'Heading 5' },
  h6: { icon: 'heading', title: 'Heading 6' },
  bold: { icon: 'bold', title: 'Bold' },
  italic: { icon: 'italic', title: 'Italic' },
  strike: { icon: 'strikethrough', title: 'Strikethrough' },
  code: { icon: 'code', title: 'Code' },
  link: { icon: 'link', title: 'Link' },
  image: { icon: 'image', title: 'Picture' },
  bullet: { icon: 'list', title: 'Bulleted list' },
  ordered: { icon: 'listOrdered', title: 'Numbered list' },
  task: { icon: 'listTask', title: 'Task list' },
  quote: { icon: 'quote', title: 'Quote' },
  fence: { icon: 'codeBlock', title: 'Code block' },
  rule: { icon: 'rule', title: 'Divider' },
  undo: { icon: 'undo', title: 'Undo' },
  redo: { icon: 'redo', title: 'Redo' },
  source: { icon: 'markdown', title: 'Edit markdown' },
}

/** The style menu's entries, in the order a word processor lists them. */
const STYLE_IDS: MarkdownStyleId[] = ['paragraph', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']

/**
 * The controls a {@link MarkdownEditor} shows when it is not told otherwise.
 *
 * The heading levels arrive through the `style` menu rather than as a row of near-identical
 * buttons: that is how a word processor presents them, it reaches all six levels and "Normal text"
 * (which is the only way to clear a heading without typing hashes), and it costs the strip one
 * control instead of seven on a phone.
 */
export const DEFAULT_MARKDOWN_TOOLS: MarkdownToolId[] = [
  'undo', 'redo', 'divider',
  'style', 'divider',
  'bold', 'italic', 'strike', 'code', 'divider',
  'link', 'image', 'divider',
  'bullet', 'ordered', 'task', 'quote', 'divider',
  'fence', 'rule', 'divider',
  'source',
]

/** Is this control a toggle (it reports `aria-pressed`) rather than a one-shot action? */
function pressedOf(id: MarkdownToolId, marks: MarkdownMarks, mode: 'rich' | 'source'): boolean | undefined {
  // The markdown switch is the one control whose state is about the VIEW rather than the caret, so
  // it is the one control that reports a state in the markdown view. Everything below is read off
  // marks that describe the PAINTED view — which the writer is not looking at there, and which the
  // editor does not recompute for a mode switch, so what would otherwise be reported is whatever
  // was live in the block the caret sat in when the switch was pressed.
  if (id === 'source') return mode === 'source'
  if (mode === 'source') return undefined
  const lit = litInRich(id, marks)
  // INSIDE A CODE BLOCK NOTHING IS LIT, because inside one nothing below can be PRESSED (see
  // markdownToolDisabled) and lit means "pressing this leaves that state". This is not a belt on
  // top of braces: `marks.code` really does arrive together with `marks.fence`, because the scanner
  // paints a whole code block as one code run and `marksAt` reads the run under the caret. So the
  // inline-code control was drawn dark AND lit at the same time — refused and claiming to be on —
  // which is the fault this header has now been corrected for three times. A control the header
  // refuses has to look refused. Found by tools/md-layout.mjs the moment its rows started reading
  // their marks off the editor instead of writing them by hand.
  return marks.fence && lit !== undefined ? false : lit
}

/** What a control reports in the painted view, before the code-block rule in {@link pressedOf}. */
function litInRich(id: MarkdownToolId, marks: MarkdownMarks): boolean | undefined {
  switch (id) {
    case 'bold': return !!marks.bold
    case 'italic': return !!marks.italic
    case 'strike': return !!marks.strike
    // A code BLOCK is NOT what this button describes. Lighting it inside one said "the caret is in
    // code" while the button itself wrote an inline backtick pair into that code — lit in a state
    // it could not leave, corrupting the thing it claimed to describe. Inside a code block it is
    // off now, and so is every control beside it that writes markdown.
    case 'code': return !!marks.code
    case 'link': return !!marks.link
    case 'image': return !!marks.image
    case 'paragraph': return !marks.heading
    case 'h1': return marks.heading === 1
    case 'h2': return marks.heading === 2
    case 'h3': return marks.heading === 3
    case 'h4': return marks.heading === 4
    case 'h5': return marks.heading === 5
    case 'h6': return marks.heading === 6
    case 'bullet': return marks.list === 'bullet'
    case 'ordered': return marks.list === 'ordered'
    case 'task': return marks.list === 'task'
    case 'quote': return !!marks.quote
    // LIT MEANS "PRESSING THIS LEAVES THAT STATE", and inside code this control cannot promise it.
    // {@link MarkdownMarks.fence} is ONE bit for TWO spellings: with fence lines the command takes
    // them away, and with four spaces the same command wraps the caret's LINE in a new pair of
    // fence lines — more code markers, in the middle of the writer's program. The editor sends
    // nothing that tells the two apart, so the control is off inside code (markdownToolDisabled),
    // and a control that cannot be pressed must not be drawn as one that could be.
    case 'fence': return false
    default: return undefined
  }
}

/**
 * The style the caret is in, as the menu's entries spell it. Anything that is not a heading reads
 * as ordinary text.
 *
 * One function so the entry the menu DRAWS as current and the entry it refuses to re-send are the
 * same fact; two spellings of it would drift.
 *
 * @internal Exported for `tools/md-layout.mjs`. `src/index.ts` does not re-export it.
 */
export function markdownCurrentStyle(marks: MarkdownMarks): MarkdownStyleId {
  return marks.heading && marks.heading > 0 ? (`h${marks.heading}` as MarkdownStyleId) : 'paragraph'
}

/**
 * The command the style menu sends when `id` is picked, or `null` when it must send nothing.
 *
 * **A style menu is a choice, not a switch.** Every heading entry is wired to the `heading()`
 * command, and that command TOGGLES — which is right for a heading BUTTON, where pressing H2 twice
 * is how a writer gets back to a paragraph, and it is what `md-commands.mjs` pins. Through a menu
 * it was a trap: the entry marked as CURRENT was the one that cleared the heading, so picking
 * "Heading 2" on a line that already said Heading 2 turned it into body text. Picking the style you
 * already have has to leave it alone, so the menu sends nothing at all rather than sending a
 * command that would undo it.
 *
 * Only in the painted view. The markdown view is edited as raw text and the editor sends no marks
 * for it, so `current` there is a guess ("Normal text") and suppressing on a guess would stop
 * "Normal text" clearing a heading the writer can plainly see in the source.
 *
 * "NORMAL TEXT" IS NEVER SUPPRESSED, because it is not one of the toggles this exists for.
 * `heading(…, 0)` clears heading syntax and hands back a line that carries none byte for byte, so
 * re-picking it cannot undo anything — and suppressing it did real harm twice over. Under a
 * whole-note mark (Ctrl+A) "make all of this ordinary text" is the one style a whole note can
 * honestly be given, and it was the one entry that was dead. In the markdown view the editor sends
 * no marks at all, so the entry that clears a heading the writer can plainly SEE in the source must
 * stay sendable on a guess.
 *
 * The note that used to stand here gave a third reason — that {@link MarkdownMarks.heading} is set
 * only for a top-level heading BLOCK, so a heading inside a quote read as "Normal text" — and that
 * reason is no longer true: the scanner sets the level per LINE and `marksAt` reads the line, so a
 * caret at the end of `> ## Title` arrives as `{heading: 2, quote: true}` and the menu draws
 * Heading 2. Measured, not assumed; `tools/md-layout.mjs` takes that document's marks from the
 * editor itself rather than writing them out by hand.
 *
 * KNOWN LIMIT: `marks` describes the caret's own block. With the whole note marked (Ctrl+A) and the
 * caret in a Heading 2, picking "Heading 2" is suppressed although the writer may have meant "make
 * all of this Heading 2" — the menu is already showing one block's style as the whole note's. The
 * toolbar is not told the selection, so it cannot tell the two apart; a different entry, and
 * "Normal text", still restyle everything.
 *
 * @internal Exported for `tools/md-layout.mjs`. `src/index.ts` does not re-export it.
 */
export function markdownStyleChoice(
  id: MarkdownStyleId, marks: MarkdownMarks, mode: 'rich' | 'source',
): MarkdownStyleId | null {
  if (mode !== 'rich') return id
  if (id === 'paragraph') return id
  return id === markdownCurrentStyle(marks) ? null : id
}

/** What decides whether a control can be pressed at all. */
export interface MarkdownToolState {
  /** What is live at the caret. */
  marks: MarkdownMarks
  /** The whole header is read-only. */
  disabled?: boolean
  /** Whether there is anything to undo. */
  canUndo?: boolean
  /** Whether there is anything to redo. */
  canRedo?: boolean
  /**
   * Which view the writer is in. Default `'rich'`.
   *
   * Every rule below that reads a mark is a rule about the PAINTED view, so in `'source'` no mark
   * takes a control away: the writer is editing the document as text, which is what they pressed
   * the switch for.
   */
  mode?: 'rich' | 'source'
}

/** Why a band refuses the writing controls: the caret is in code, or in a block shown as source. */
export type MarkdownRefusal = 'code' | 'raw'

/**
 * The band the caret is in refuses every control that writes markdown — which one, or `null`.
 *
 * ONE FUNCTION, because the refusal and the reason drawn on screen have to be the same fact. They
 * were two: {@link markdownToolDisabled} took thirteen controls away and the header said nothing
 * at all, so a writer who indented a read-aloud line by four spaces — an indented code block to
 * every markdown reader there is — met a header where every writing control had gone dark at once
 * with no word anywhere on the screen to say why or how to get out. A raw band at least labels
 * itself on the document (`lib-mde__band`: table, html, front matter); a code block carries no
 * label at all. Written as two rules, one of them would eventually refuse where the other stayed
 * quiet; written as one, the note cannot disagree with the dark buttons.
 *
 * `disabled` is NOT a band and is not reported here: a read-only document is refused everywhere,
 * which is a fact about the document rather than about the caret's block, and it is already said by
 * the whole header being dark. Neither is the markdown view, where nothing is refused at all.
 *
 * @internal Exported for `tools/md-layout.mjs`. `src/index.ts` does not re-export it.
 */
export function markdownBandRefusal(state: MarkdownToolState): MarkdownRefusal | null {
  const { marks, disabled, mode = 'rich' } = state
  if (disabled || mode === 'source') return null
  if (marks.raw) return 'raw'
  if (marks.fence) return 'code'
  return null
}

/**
 * Can this control be pressed? A disabled one cannot hold the toolbar's tab stop either.
 *
 * @internal Exported for `tools/md-layout.mjs`. `src/index.ts` does not re-export it.
 */
export function markdownToolDisabled(id: MarkdownToolId, state: MarkdownToolState): boolean {
  const { marks, disabled, canUndo, canRedo, mode } = state
  if (id === 'divider') return true
  // The markdown switch stays live even in a read-only document: it is a way of reading.
  if (id === 'source') return false
  // Undo and redo write no markdown of their own — they put back a document the writer already
  // had — so they stay live inside a raw band. Taking them away there would strand a writer who
  // had just typed into a table and wanted it back.
  if (id === 'undo') return !!disabled || canUndo === false
  if (id === 'redo') return !!disabled || canRedo === false
  if (disabled) return true
  // THE MARKDOWN VIEW IS NOT THE PAINTED ONE, and every rule left below reads a mark that describes
  // the painted one. In the markdown view the writer has one text box holding the document as
  // markdown: there is no raw BAND, because all of it is source; there is no painted picture to
  // nest a second one inside; and a backtick typed into a fence is exactly what somebody switched
  // views to type. The editor sends no marks for this view, but it recomputes them on a caret move
  // and a mode switch is not one — so the marks standing here are the ones that were live in the
  // block the caret sat in when the switch was pressed, and the raw-band rule below read them and
  // disabled the WHOLE header in the markdown view for a writer whose caret had been in a table.
  // The markdown switch is the one control the owner's sentence names outright; a switch that
  // lands the writer in a dead header has not honoured it.
  if (mode === 'source') return false
  // A RAW BAND is shown byte for byte precisely because nothing may rewrite it: a table, front
  // matter, HTML, math, a footnote or a link definition. A CODE BLOCK is the writer's program,
  // whichever way it is spelled, and markdown written into it is not markup: `**` inside a fence is
  // two characters the writer has to delete again — painted literally in the rich view, because the
  // scanner paints no inline marks in code, and sitting in their code in the markdown view. Both
  // views, which is the one thing the owner's sentence says may never happen. Only the inline-code
  // control was ever taken off here, so Bold, Italic and Strikethrough each spliced markers into
  // code on one press; so did Quote, the list controls, the rule and every entry of the style menu.
  //
  // THE CODE-BLOCK CONTROL IS OFF HERE TOO, and that is an honest answer rather than a missing one.
  // Its command can take fence lines away, but the header is not told which spelling the caret is
  // in ({@link MarkdownMarks.fence} is one bit for both), and in four-space code the same press
  // writes fence lines into the middle of the program. Undo, redo and the markdown switch are all
  // decided above and stay live, so a writer who has just made a fence can still take it off and
  // can still edit the block as text.
  //
  // AND THE WRITER IS TOLD WHICH BAND THIS IS, by the same call the refusal is made with — see
  // markdownBandRefusal for why the rule and the reason on screen may not be two rules.
  if (markdownBandRefusal(state)) return true
  // The caret is inside a picture's name already. `insertImage` only ever INSERTS, so pressing it
  // here nested a second, empty `![]()` inside the name the writer was reading. There is no
  // "remove picture" command for the header to bind to, so refusing is the honest answer.
  if (id === 'image' && marks.image) return true
  return false
}

/** No marks at all — what the header reads in the markdown view. One object, so it is stable. */
const NO_MARKS: MarkdownMarks = {}

/**
 * The word the header draws for each band, and the sentence behind it.
 *
 * The word is short because it is drawn inside a strip that already wraps to three rows in the
 * narrowest column an app gives it (314px in tabletopdlc's battle notes); the sentence carries the
 * part that does not fit, on the tooltip. Both are overridable for translation.
 */
const REASON_TEXT: Record<MarkdownRefusal, string> = { code: 'Code block', raw: 'Source' }
const REASON_TITLE: Record<MarkdownRefusal, string> = {
  code: 'Formatting is off inside a code block: markdown typed here would be characters in the code, not markup.',
  raw: 'This block is shown as source, byte for byte, so the header may not rewrite it.',
}

// Keep the caret where it is: taking focus out of the text would lose the selection the command is
// about to act on, and on a phone it would also drop the keyboard. Module scope, because the menu
// and the strip both need it and neither owns the other.
const hold = (e: ReactMouseEvent<HTMLElement>) => e.preventDefault()

/** Props for {@link MarkdownStyleMenu}. */
export interface MarkdownStyleMenuProps {
  /** The style the caret is in; drawn as the chosen entry. */
  current: MarkdownStyleId
  /** Viewport x of the menu's left edge — it is `position: fixed`, so these are viewport units. */
  x: number
  /** Viewport y of the menu's top edge. */
  y: number
  /** Accessible name of the listbox. */
  label: string
  /** The name to draw for an entry, so the header's `labels` reach the menu. */
  nameOf: (id: MarkdownStyleId) => string
  /** The writer picked an entry. */
  onPick: (id: MarkdownStyleId) => void
  /** Keys that belong to the menu rather than to the toolbar behind it. */
  onKeyDown?: (e: ReactKeyboardEvent<HTMLDivElement>) => void
  /** The menu box, so the opener can measure it and place it. */
  menuRef?: Ref<HTMLDivElement>
  /** Each entry in turn, so the opener can move focus between them. */
  optionRef?: (index: number, el: HTMLButtonElement | null) => void
}

/**
 * The block-style menu: one listbox of the seven styles, placed against the viewport.
 *
 * Split out of {@link MarkdownToolbar} so it can be rendered — and therefore MEASURED — on its own.
 * It exists only while the trigger is open, so nothing that rendered the closed header could ever
 * see its box, and it shipped with no stylesheet at all: `position: static` made it an ordinary
 * flex item of the strip, which tripled the header's height and pushed the other controls off the
 * end. `tools/md-layout.mjs` renders this and measures it in all three engines.
 *
 * @internal Not re-exported from `src/index.ts`: it is not part of the library's surface.
 */
export function MarkdownStyleMenu({
  current, x, y, label, nameOf, onPick, onKeyDown, menuRef, optionRef,
}: MarkdownStyleMenuProps) {
  return (
    <div
      ref={menuRef}
      className="lib-mde__menu"
      role="listbox"
      aria-label={label}
      style={{ left: x, top: y }}
      onKeyDown={onKeyDown}
    >
      {STYLE_IDS.map((id, k) => (
        <button
          key={id}
          ref={el => optionRef?.(k, el)}
          type="button"
          role="option"
          aria-selected={id === current}
          aria-label={nameOf(id)}
          className={['lib-mde__opt', `lib-mde__opt--${id}`, id === current ? 'is-on' : null]
            .filter(Boolean).join(' ')}
          tabIndex={-1}
          onMouseDown={hold}
          onClick={() => onPick(id)}
        >
          {nameOf(id)}
        </button>
      ))}
    </div>
  )
}

/**
 * The word-processor header for {@link MarkdownEditor}: a `role="toolbar"` strip of icon buttons
 * that insert markdown, plus a block-style menu.
 *
 * Exported on its own so an app can place the header where it likes — above the document, in a
 * page header, in a dialog's title bar — and still drive one editor. Pair it with the editor's
 * `onStateChange` (for `marks`, `mode`, `canUndo`, `canRedo`) and its imperative `run`.
 *
 * Keyboard: one roving tab stop, so the header is a single stop in the page's tab order and the
 * arrow keys move inside it (Home and End jump to the ends), which is what a toolbar is supposed
 * to do. Every button is `type="button"` and cancels `mousedown`, so pressing one never takes
 * focus out of the text — the caret and the selection are still there when the edit is applied.
 * (A command reads the selection from the textarea's own `selectionStart`, which a textarea keeps
 * while it is not focused, so the style menu may take focus for its arrow keys without losing the
 * place it is about to act on.) The strip WRAPS when its controls do not fit across the box an app
 * gives it, so every control is on screen at a real width: it scrolled sideways instead until this
 * wave, and in tabletopdlc's 314px battle notes column that left 4 of the 16 default controls
 * inside the strip, the markdown switch — the last one in the order — 468px past an edge with no
 * scrollbar to say the strip could be swiped at all. Measured at 314px and 360px, in all three
 * engines and in the app's own theme, by `tools/md-layout.mjs`.
 *
 * Styled by `styles/mdeditor.css` (`lib-mde__bar`, `lib-mde__tool`, `lib-mde__sep`,
 * `lib-mde__menu`).
 */
export function MarkdownToolbar({
  items = DEFAULT_MARKDOWN_TOOLS, marks = {}, mode = 'rich', canUndo, canRedo,
  disabled, onCommand, labels, reasons, reasonTitles, label = 'Formatting', className,
}: MarkdownToolbarProps) {
  const buttons = useRef<Array<HTMLButtonElement | null>>([])
  const options = useRef<Array<HTMLButtonElement | null>>([])
  const trigger = useRef<HTMLButtonElement | null>(null)
  const menu = useRef<HTMLDivElement>(null)
  /** The style button's rect when the menu was opened; the menu is placed from it. */
  const anchor = useRef({ left: 0, top: 0, bottom: 0 })
  /** Whether the menu was opened from the keyboard, and so should take focus. */
  const grabFocus = useRef(false)
  const [roving, setRoving] = useState(0)
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState({ x: 0, y: 0 })

  const nameOf = (id: Exclude<MarkdownToolId, 'divider'>) => labels?.[id] ?? TOOLS[id].title
  /**
   * The marks this header is entitled to read.
   *
   * Every one of them describes the PAINTED view: the runs the caret sits in, and the kind of the
   * block it sits in. In the markdown view there is no such block — the document is one text box
   * holding markdown — so none of them says anything true about what the writer is editing, and
   * the header reads none of them. That is what the marks MEAN and not a patch for a stale value:
   * the editor recomputes them on a caret move, a mode switch is not one, and the header has to be
   * right either way.
   */
  const here: MarkdownMarks = mode === 'source' ? NO_MARKS : marks
  /** The style the caret is in. Anything that is not a heading reads as ordinary text. */
  const current = markdownCurrentStyle(here)

  const isOff = (id: MarkdownToolId): boolean =>
    markdownToolDisabled(id, { marks: here, disabled, canUndo, canRedo, mode })

  /**
   * Which band is refusing the writing controls, from the same call that refuses them.
   *
   * Read once and used three times — for the word on screen, for its tooltip, and to close a menu
   * that must not stay open over a trigger that has just gone dark — so the header cannot end up
   * saying one thing and doing another.
   */
  const refusal = markdownBandRefusal({ marks: here, disabled, canUndo, canRedo, mode })

  /**
   * The indexes that can hold focus. Dividers and disabled controls are left out on purpose: a
   * roving tab stop parked on a disabled button cannot be focused, which would make the whole
   * header unreachable from the keyboard — undo and redo start disabled, and they come first.
   */
  const stops = items.map((id, i) => (isOff(id) ? -1 : i)).filter(i => i >= 0)
  const focused = stops.includes(roving) ? roving : (stops[0] ?? -1)

  const move = (to: number) => {
    setRoving(to)
    buttons.current[to]?.focus()
  }

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (stops.length === 0) return
    const here = Math.max(0, stops.indexOf(focused))
    let next: number
    if (e.key === 'ArrowRight') next = (here + 1) % stops.length
    else if (e.key === 'ArrowLeft') next = (here - 1 + stops.length) % stops.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = stops.length - 1
    else return
    e.preventDefault()
    move(stops[next])
  }

  /* ---------------------------------------------------------------- the style menu */

  const openMenu = (index: number, fromKeyboard: boolean) => {
    const box = buttons.current[index]?.getBoundingClientRect()
    if (box) {
      anchor.current = { left: box.left, top: box.top, bottom: box.bottom }
      setAt({ x: box.left, y: box.bottom + 4 })
    }
    grabFocus.current = fromKeyboard
    setOpen(true)
  }

  // Place the menu against the viewport, and take focus when the keyboard opened it. The position
  // is computed from the anchor rect rather than from `at`, so re-running this cannot walk the
  // menu across the screen.
  useLayoutEffect(() => {
    if (!open) return
    const el = menu.current
    if (!el) return
    const box = el.getBoundingClientRect()
    const x = Math.max(8, Math.min(anchor.current.left, window.innerWidth - box.width - 8))
    const below = anchor.current.bottom + 4
    const y = below + box.height > window.innerHeight - 8
      ? Math.max(8, anchor.current.top - box.height - 4)
      : below
    setAt(was => (Math.abs(was.x - x) < 0.5 && Math.abs(was.y - y) < 0.5 ? was : { x, y }))
    if (grabFocus.current) {
      grabFocus.current = false
      options.current[STYLE_IDS.indexOf(current)]?.focus()
    }
  }, [open, at, current])

  useEffect(() => {
    if (!open) return
    const close = () => setOpen(false)
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node
      // The trigger closes the menu through its own click handler; closing here as well would
      // reopen it on the very same press.
      if (trigger.current?.contains(target) || menu.current?.contains(target)) return
      close()
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('mousedown', onDown, true)
    document.addEventListener('keydown', onKey)
    window.addEventListener('resize', close)
    // Capture, so scrolling the document the editor sits in closes it too: the menu is fixed and
    // would otherwise stay behind while its button moved away.
    window.addEventListener('scroll', close, true)
    return () => {
      document.removeEventListener('mousedown', onDown, true)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [open])

  // A header that goes read-only under an open menu must not leave it standing — and neither must
  // one whose caret has just crossed into a raw band or into a code block, where the trigger itself
  // is now disabled. A menu left open over a disabled trigger still writes: every entry of it is a
  // heading command, and `## ` written into a code line is code the writer did not type.
  // `here`, not `marks`: in the markdown view the trigger is live, so there is nothing to close.
  useEffect(() => { if (disabled || refusal) setOpen(false) }, [disabled, refusal])

  const onMenuKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End', 'Escape', 'Tab', 'ArrowLeft', 'ArrowRight']
    if (!keys.includes(e.key)) return
    // The menu is a child of the toolbar, so its keys must not also drive the roving tab stop.
    e.stopPropagation()
    if (e.key === 'Tab') { setOpen(false); return }
    e.preventDefault()
    if (e.key === 'Escape') { setOpen(false); trigger.current?.focus(); return }
    // Left and right belong to the toolbar, and it is behind an open menu: swallow them.
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') return
    const last = STYLE_IDS.length - 1
    const here = options.current.findIndex(o => o === document.activeElement)
    const to = e.key === 'Home' ? 0
      : e.key === 'End' ? last
        : e.key === 'ArrowDown' ? (here < 0 ? 0 : Math.min(last, here + 1))
          : (here <= 0 ? 0 : here - 1)
    options.current[to]?.focus()
  }

  const choose = (id: MarkdownStyleId) => {
    setOpen(false)
    // Picking the style the menu already shows as current must leave the document alone; see
    // markdownStyleChoice for why that means sending nothing rather than sending the command.
    const send = markdownStyleChoice(id, here, mode)
    if (send) onCommand(send)
  }

  const styleName = nameOf('style')

  return (
    <div
      className={['lib-mde__bar', className].filter(Boolean).join(' ')}
      role="toolbar"
      aria-label={label}
      aria-orientation="horizontal"
      onKeyDown={onKeyDown}
    >
      {items.map((id, i) => {
        if (id === 'divider') return <span key={`sep${i}`} className="lib-mde__sep" aria-hidden="true" />
        const tool = TOOLS[id]
        if (!tool) return null
        const name = nameOf(id)
        const pressed = pressedOf(id, here, mode)
        const off = isOff(id)

        if (id === 'style') {
          return (
            <button
              key={id}
              ref={el => { buttons.current[i] = el; trigger.current = el }}
              type="button"
              className="lib-mde__tool lib-mde__tool--style"
              title={styleName}
              // The visible text says which style it is; the name says what the control is, so a
              // screen reader hears both. Every button in this strip carries an accessible name.
              aria-label={`${styleName}: ${nameOf(current)}`}
              aria-haspopup="listbox"
              aria-expanded={open}
              disabled={off}
              tabIndex={i === focused ? 0 : -1}
              onFocus={() => setRoving(i)}
              onMouseDown={hold}
              onKeyDown={e => {
                if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
                e.preventDefault()
                e.stopPropagation()
                openMenu(i, true)
              }}
              onClick={() => {
                if (open) { setOpen(false); return }
                openMenu(i, document.activeElement === trigger.current)
              }}
            >
              <span className="lib-mde__style-name">{nameOf(current)}</span>
              <span className="lib-mde__caret" aria-hidden="true" />
            </button>
          )
        }

        return (
          <button
            key={id}
            ref={el => { buttons.current[i] = el }}
            type="button"
            className={['lib-mde__tool', pressed ? 'is-on' : null].filter(Boolean).join(' ')}
            title={name}
            aria-label={name}
            aria-pressed={pressed}
            disabled={off}
            tabIndex={i === focused ? 0 : -1}
            onFocus={() => setRoving(i)}
            onMouseDown={hold}
            onClick={() => onCommand(id)}
          >
            <Icon name={tool.icon} size={17} />
          </button>
        )
      })}

      {/* WHY THE CONTROLS ARE DARK, in the strip where the dark controls are. Text and not a
          button: there is nothing to press, and a fourth focusable thing in a strip whose keyboard
          model is one roving tab stop would be a stop that does nothing. It is not aria-hidden —
          a screen reader hears each control's own disabled state, and this is the one place the
          REASON is written down. */}
      {refusal && (
        <span className="lib-mde__why" title={reasonTitles?.[refusal] ?? REASON_TITLE[refusal]}>
          {reasons?.[refusal] ?? REASON_TEXT[refusal]}
        </span>
      )}

      {open && (
        <MarkdownStyleMenu
          current={current}
          x={at.x}
          y={at.y}
          label={styleName}
          nameOf={nameOf}
          onPick={choose}
          onKeyDown={onMenuKeyDown}
          menuRef={menu}
          optionRef={(k, el) => { options.current[k] = el }}
        />
      )}
    </div>
  )
}
