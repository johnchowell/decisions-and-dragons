import { useId } from 'react'
import type { InputHTMLAttributes, ReactNode } from 'react'

/** Props for the labelled text input. Every other prop goes to the `<input>`. */
export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'className'> {
  /** Visible label. Always give one; a placeholder is not a label. */
  label: ReactNode
  /** Helper text under the input. Hidden while `error` is shown. */
  hint?: ReactNode
  /** Error message. Sets `aria-invalid` and replaces the hint. Say what to do next. */
  error?: ReactNode
  /** Text before the error message, for example 'Error:', so the state never depends on color. Default none. */
  errorPrefix?: ReactNode
  /** Use the mono font for the value (URLs, keys, IDs, numbers). */
  mono?: boolean
  /** Class on the field wrapper. */
  className?: string
  /** Class on the `<input>`. */
  inputClassName?: string
}

/**
 * A text input with a label, a hint and an error message, wired with `htmlFor`,
 * `aria-describedby` and `aria-invalid`. Styled by styles/ui.css (`lib-field*`, `--lib-field-*`).
 */
export function TextField({ label, hint, error, errorPrefix, mono, className, inputClassName, id, ...input }: TextFieldProps) {
  const auto = useId()
  const inputId = id ?? auto
  const noteId = `${inputId}-note`
  const hasError = error != null && error !== false && error !== ''
  const note = hasError ? error : hint
  return (
    <div className={['lib-field', hasError ? 'is-invalid' : '', className].filter(Boolean).join(' ')}>
      <label className="lib-field__label" htmlFor={inputId}>{label}</label>
      <input
        {...input}
        id={inputId}
        className={['lib-field__input', mono ? 'lib-field__input--mono' : '', inputClassName].filter(Boolean).join(' ')}
        aria-invalid={hasError || undefined}
        aria-describedby={note != null ? noteId : undefined}
      />
      {hasError ? (
        <div id={noteId} className="lib-field__error">
          <svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" aria-hidden="true">
            <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />
          </svg>
          <span>{errorPrefix != null && <>{errorPrefix} </>}{error}</span>
        </div>
      ) : hint != null ? (
        <div id={noteId} className="lib-field__hint">{hint}</div>
      ) : null}
    </div>
  )
}
