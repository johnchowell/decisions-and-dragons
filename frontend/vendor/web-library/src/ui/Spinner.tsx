/** Props for the loading indicator. */
export interface SpinnerProps {
  /** Announced/visible loading text. Default "Loading…". */
  label?: string
  className?: string
}

/** Loading indicator. Purely CSS-driven, so themes decide how it looks. */
export function Spinner({ label = 'Loading…', className }: SpinnerProps) {
  return (
    <span className={['lib-spinner', className].filter(Boolean).join(' ')} role="status" aria-live="polite">
      <span className="lib-spinner__label">{label}</span>
    </span>
  )
}
