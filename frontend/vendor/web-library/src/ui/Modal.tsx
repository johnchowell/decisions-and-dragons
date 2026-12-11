import { useEffect } from 'react'
import type { ReactNode } from 'react'

/** Props for the overlay dialog. */
export interface ModalProps {
  /** Render (true) or hide (false) the dialog. */
  open: boolean
  /** Called on Escape, click-outside, or your own close control. */
  onClose: () => void
  /** Optional heading rendered above the children. */
  title?: ReactNode
  children: ReactNode
  /** Panel width (CSS size). Defaults to the stylesheet's min(430px, 100%). */
  width?: number | string
  className?: string
}

/**
 * Minimal overlay dialog: click-outside and Escape both close it.
 * Styled by styles/ui.css (`lib-modal*`).
 */
export function Modal({ open, onClose, title, children, width, className }: ModalProps) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null
  return (
    <div className="lib-modal-overlay" onClick={onClose}>
      <div
        className={['lib-modal', className].filter(Boolean).join(' ')}
        role="dialog"
        aria-modal="true"
        style={width !== undefined ? { width } : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        {title !== undefined && <h3 className="lib-modal__title">{title}</h3>}
        {children}
      </div>
    </div>
  )
}
