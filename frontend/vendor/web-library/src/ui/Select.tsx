import { useEffect, useRef, useState } from 'react'

/** One dropdown entry: the stored value and its display label. */
export interface SelectOption {
  value: string
  label: string
}

/** Props for the themeable dropdown. */
export interface SelectProps {
  /** Currently selected option value. */
  value: string
  options: SelectOption[]
  /** Called with the chosen option's value. */
  onChange: (value: string) => void
  /** Fixed control width (CSS size). Defaults to content width. */
  width?: number | string
  disabled?: boolean
  /** Accessible name for the button (no visible label is rendered). */
  ariaLabel?: string
  className?: string
}

/**
 * Styled dropdown (extracted from tabletopdlc's PixelSelect). Unlike a native
 * <select>, the menu is plain DOM, so it inherits the app's fonts and styling
 * instead of the browser's chrome. Styled by styles/ui.css (`lib-select__*`).
 */
export function Select({ value, options, onChange, width, disabled, ariaLabel, className }: SelectProps) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const cur = options.find((o) => o.value === value) ?? options[0]

  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div className={['lib-select', className].filter(Boolean).join(' ')} ref={ref} style={{ width }}>
      <button
        type="button"
        className="lib-select__btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
      >
        <span>{cur?.label}</span>
        <span className="lib-select__caret" aria-hidden="true" />
      </button>
      {open && (
        <ul className="lib-select__menu" role="listbox">
          {options.map((o) => (
            <li key={o.value} role="option" aria-selected={o.value === value}>
              <button
                type="button"
                className={`lib-select__opt ${o.value === value ? 'is-active' : ''}`}
                onClick={() => { onChange(o.value); setOpen(false) }}
              >
                {o.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
