import type { ReactNode } from 'react'

/** One choice in a {@link SegmentedControl}. */
export interface SegmentedOption<T extends string> {
  /** The value that `onChange` receives when this choice is selected. */
  value: T
  /** Visible label. */
  label: ReactNode
  /** Tooltip and extra accessible description. */
  title?: string
  /** Disable this one choice. */
  disabled?: boolean
}

/** Props for {@link SegmentedControl}. */
export interface SegmentedControlProps<T extends string> {
  /** The choices, in display order. */
  options: SegmentedOption<T>[]
  /** The selected value. */
  value: T
  /** Called with the new value when the user selects a different choice. */
  onChange: (value: T) => void
  /** Accessible name of the group (for example "Sort by"). */
  ariaLabel: string
  /** Optional visible label shown before the buttons. */
  label?: ReactNode
  /** Extra class on the root. */
  className?: string
}

/**
 * A row of mutually exclusive buttons (a segmented control). Exactly one choice is selected;
 * each button reports its state with `aria-pressed`.
 *
 * Classes: `lib-segmented`, `lib-segmented__label`, `lib-segmented__group`, `lib-segmented__btn`,
 * `lib-segmented__btn--on`. Tokens: `--lib-seg-bg`, `--lib-seg-border`, `--lib-seg-ink`,
 * `--lib-seg-on-bg`, `--lib-seg-on-ink`, `--lib-seg-radius`, `--lib-seg-font-size`, `--lib-seg-pad`.
 */
export function SegmentedControl<T extends string>({ options, value, onChange, ariaLabel, label, className }: SegmentedControlProps<T>) {
  return (
    <div className={`lib-segmented${className ? ` ${className}` : ''}`}>
      {label != null && <span className="lib-segmented__label">{label}</span>}
      <div className="lib-segmented__group" role="group" aria-label={ariaLabel}>
        {options.map((o) => {
          const on = o.value === value
          return (
            <button key={o.value} type="button" title={o.title} disabled={o.disabled}
              className={`lib-segmented__btn${on ? ' lib-segmented__btn--on' : ''}`} aria-pressed={on}
              onClick={() => { if (!on) onChange(o.value) }}>
              {o.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}
