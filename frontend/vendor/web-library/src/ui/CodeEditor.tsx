import { useLayoutEffect, useMemo, useRef } from 'react'
import type { KeyboardEvent, UIEvent } from 'react'
import type { Highlighter } from './codeLanguage'

/** Props for {@link CodeEditor}. */
export interface CodeEditorProps {
  /** The text. Controlled. */
  value: string
  /** Receives every edit. */
  onChange: (value: string) => void
  /** Colours the text as it is typed (see {@link Highlighter}; load styles/highlight.css). */
  highlight?: Highlighter
  /** highlight.js language of the text (e.g. from codeLanguage). */
  language?: string
  /** Ctrl/Cmd+S. */
  onSave?: () => void
  /** Escape. */
  onCancel?: () => void
  /** Spaces one Tab inserts. Default 4 for Python, 2 otherwise. */
  indent?: number
  readOnly?: boolean
  autoFocus?: boolean
  /**
   * Put the caret here whenever these two numbers change — how a caret survives a switch between
   * two editors of the same text. It is not a controlled selection: the editor never fights the
   * writer, it only obeys a pair of offsets it has not already obeyed.
   */
  selection?: { start: number; end: number }
  /** Reports the caret, or the selection, after every move. UTF-16 offsets. */
  onSelectionChange?: (start: number, end: number) => void
  /** Accessible name of the text box. Default 'Code'. */
  label?: string
  className?: string
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * Insert text at the caret (replacing the selection) the way typing does. execCommand keeps the
 * browser's undo history, which setting a controlled value would wipe; the fallback edits the value.
 */
function insertText(ta: HTMLTextAreaElement, text: string, onChange: (v: string) => void) {
  ta.focus()
  if (typeof document.execCommand === 'function' && document.execCommand('insertText', false, text)) return
  const s = ta.selectionStart
  onChange(ta.value.slice(0, s) + text + ta.value.slice(ta.selectionEnd))
  requestAnimationFrame(() => { ta.selectionStart = ta.selectionEnd = s + text.length })
}

/**
 * A code editor with no runtime dependencies: a transparent textarea over a coloured &lt;pre&gt;
 * that shares its metrics, and a line-number gutter. Tab / Shift+Tab indent and outdent, Enter
 * keeps the line's indentation (one level more after an opening bracket or a colon), Ctrl/Cmd+S
 * saves and Escape cancels. Colouring comes from the app's `highlight`; without it the text is plain.
 * Styled by styles/codeeditor.css (`lib-ce*`), gutter colours shared with CodeBlock's tokens.
 */
export function CodeEditor({
  value, onChange, highlight, language, onSave, onCancel, indent, readOnly, autoFocus,
  selection, onSelectionChange, label = 'Code', className,
}: CodeEditorProps) {
  const area = useRef<HTMLTextAreaElement>(null)
  const pre = useRef<HTMLPreElement>(null)
  const gutter = useRef<HTMLPreElement>(null)
  const unit = ' '.repeat(indent ?? (language === 'python' ? 4 : 2))

  // The extra newline keeps the last line as tall under the caret as in the textarea.
  const html = useMemo(() => {
    const coloured = highlight && language && value.length <= 100_000 ? highlight(value, language) : undefined
    return (coloured ?? esc(value)) + '\n'
  }, [value, highlight, language])
  const numbers = useMemo(() => {
    const n = value.split('\n').length
    return Array.from({ length: n }, (_, i) => i + 1).join('\n') + '\n'
  }, [value])

  useLayoutEffect(() => { if (autoFocus) area.current?.focus() }, [autoFocus])

  // Obey a pair of offsets once. Re-applying the same pair would drag the caret back every time
  // the parent re-rendered, so what has already been obeyed is remembered.
  const obeyed = useRef('')
  useLayoutEffect(() => {
    const ta = area.current
    if (!ta || !selection) return
    const key = `${selection.start}:${selection.end}`
    if (obeyed.current === key) return
    obeyed.current = key
    ta.focus({ preventScroll: true })
    ta.setSelectionRange(selection.start, selection.end)
  }, [selection])

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const ta = e.currentTarget
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); onSave?.(); return }
    // Handled here, so a pane or dialog around the editor does not also close on it.
    if (e.key === 'Escape') { e.preventDefault(); onCancel?.(); return }
    if (readOnly) return
    const s = ta.selectionStart
    const lineStart = ta.value.lastIndexOf('\n', s - 1) + 1
    if (e.key === 'Tab') {
      e.preventDefault()
      if (!e.shiftKey) { insertText(ta, unit, onChange); return }
      const lead = /^ */.exec(ta.value.slice(lineStart))![0].length
      const cut = Math.min(lead, unit.length)
      if (cut === 0) return
      ta.setSelectionRange(lineStart, lineStart + cut)
      if (!(typeof document.execCommand === 'function' && document.execCommand('delete'))) {
        onChange(ta.value.slice(0, lineStart) + ta.value.slice(lineStart + cut))
      }
      const caret = Math.max(lineStart, s - cut)
      requestAnimationFrame(() => ta.setSelectionRange(caret, caret))
      return
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
      const line = ta.value.slice(lineStart, s)
      let lead = /^[ \t]*/.exec(line)![0]
      if (/[{[(:]\s*$/.test(line)) lead += unit
      e.preventDefault()
      insertText(ta, '\n' + lead, onChange)
    }
  }

  const onScroll = (e: UIEvent<HTMLTextAreaElement>) => {
    const t = e.currentTarget
    if (pre.current) { pre.current.scrollTop = t.scrollTop; pre.current.scrollLeft = t.scrollLeft }
    if (gutter.current) gutter.current.scrollTop = t.scrollTop
  }

  return (
    <div className={['lib-ce', className].filter(Boolean).join(' ')}>
      <pre ref={gutter} className="lib-ce__gutter" aria-hidden="true">{numbers}</pre>
      <div className="lib-ce__main">
        <pre ref={pre} className="lib-ce__pre" aria-hidden="true">
          <code className={highlight ? 'hljs' : undefined} dangerouslySetInnerHTML={{ __html: html }} />
        </pre>
        <textarea
          ref={area}
          className="lib-ce__area"
          value={value}
          aria-label={label}
          readOnly={readOnly}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          wrap="off"
          onChange={e => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          onScroll={onScroll}
          onSelect={e => onSelectionChange?.(e.currentTarget.selectionStart, e.currentTarget.selectionEnd)}
        />
      </div>
    </div>
  )
}
