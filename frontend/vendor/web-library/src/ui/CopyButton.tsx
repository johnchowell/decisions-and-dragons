import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Icon } from './Icon'

/**
 * Put `text` on the clipboard, returning whether it landed.
 *
 * The async Clipboard API is unavailable on insecure origins and can be denied by permission, so
 * this falls back to a hidden textarea + `execCommand('copy')`, which still works there.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    try {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.setAttribute('readonly', '')
      ta.style.position = 'fixed'
      ta.style.top = '0'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      const ok = document.execCommand('copy')
      ta.remove()
      return ok
    } catch {
      return false
    }
  }
}

/** Props for {@link CopyButton}. */
export interface CopyButtonProps {
  /** Text placed on the clipboard when the button is pressed. */
  value: string
  /** Visible label. Omit for an icon-only button. */
  label?: ReactNode
  /** Label shown in place of `label` for `feedbackMs` after a successful copy. Default 'Copied'. */
  copiedLabel?: ReactNode
  /** How long the copied state persists, in ms. Default 1600. */
  feedbackMs?: number
  /** Accessible name and tooltip. Default 'Copy'. */
  title?: string
  /** Drop the leading icon and render the label alone. */
  hideIcon?: boolean
  /** Icon size in px. Default 14. */
  iconSize?: number
  /** Disable the button. */
  disabled?: boolean
  /** Called after the value reaches the clipboard — wire the app's toast here. */
  onCopied?: (value: string) => void
  /** Called when both the Clipboard API and the textarea fallback fail. */
  onError?: (value: string) => void
  className?: string
}

/**
 * Copy-to-clipboard button (generalized from portfolio's `CopyLinkButton`, which every app had
 * been re-implementing). Swaps its icon and label to a confirmation for a moment after a
 * successful copy, so it reads as done without needing a toast — apps that want one can wire
 * `onCopied`.
 *
 * Styled by `styles/ui.css` (`lib-copybtn*`, `--lib-copybtn-*` tokens); the component itself is
 * logic only.
 */
export function CopyButton({
  value,
  label,
  copiedLabel = 'Copied',
  feedbackMs = 1600,
  title = 'Copy',
  hideIcon,
  iconSize = 14,
  disabled,
  onCopied,
  onError,
  className,
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // A press right before unmount would otherwise setState on a dead component.
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])

  const onClick = useCallback(async (e: React.MouseEvent) => {
    // Copy buttons are routinely nested inside clickable rows/cards.
    e.stopPropagation()
    if (await copyText(value)) {
      setCopied(true)
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => setCopied(false), feedbackMs)
      onCopied?.(value)
    } else {
      onError?.(value)
    }
  }, [value, feedbackMs, onCopied, onError])

  const shown = copied ? copiedLabel : label
  return (
    <button
      type="button"
      className={['lib-copybtn', copied ? 'is-copied' : '', className].filter(Boolean).join(' ')}
      title={title}
      aria-label={title}
      aria-live="polite"
      disabled={disabled}
      onClick={onClick}
    >
      {!hideIcon && <Icon name={copied ? 'check' : 'copy'} size={iconSize} className="lib-copybtn__icon" />}
      {shown !== undefined && shown !== null && shown !== '' && (
        <span className="lib-copybtn__label">{shown}</span>
      )}
    </button>
  )
}
