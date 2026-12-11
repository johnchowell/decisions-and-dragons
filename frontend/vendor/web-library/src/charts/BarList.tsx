import type { ReactNode } from 'react'

/** One row: category label + magnitude (bar lengths scale to the max value). */
export interface BarListItem {
  label: string
  value: number
  /** Fill for this one bar; overrides the list-wide `color` (e.g. color bars by group). */
  color?: string
}

export interface BarListProps {
  items: BarListItem[]
  /** Fill color for the bars. Any CSS color, including var(--token) refs. */
  color?: string
  /**
   * false (default): single row per item — label | track | value.
   * true: label + value on one line with a full-width track underneath.
   */
  stacked?: boolean
  /** Format the numeric value shown next to each bar. */
  formatValue?: (value: number) => ReactNode
  /** Shown when items is empty. */
  emptyText?: string
  className?: string
}

/**
 * Horizontal bar list for category totals (top referrers, tool usage, ...).
 * Merged from tabletopdlc's BarList (row layout) and shadowprecision's
 * CountBars (stacked layout). Styled by styles/charts.css (`lib-barlist__*`).
 */
export function BarList({
  items,
  color = 'var(--lib-chart-1, #2f81ff)',
  stacked = false,
  formatValue,
  emptyText = 'No data yet.',
  className,
}: BarListProps) {
  if (items.length === 0) return <p className="lib-chart__empty">{emptyText}</p>
  const max = Math.max(1, ...items.map((i) => i.value))
  const cls = ['lib-barlist', stacked ? 'lib-barlist--stacked' : '', className]
    .filter(Boolean).join(' ')
  return (
    <div className={cls}>
      {items.map((it, i) => {
        const fill = (
          <span className="lib-barlist__track">
            <span
              className="lib-barlist__fill"
              style={{ width: `${(it.value / max) * 100}%`, background: it.color ?? color }}
            />
          </span>
        )
        const label = <span className="lib-barlist__label" title={it.label}>{it.label}</span>
        const value = (
          <span className="lib-barlist__value">
            {formatValue ? formatValue(it.value) : it.value}
          </span>
        )
        return stacked ? (
          <div key={`${it.label}-${i}`} className="lib-barlist__row">
            <span className="lib-barlist__head">{label}{value}</span>
            {fill}
          </div>
        ) : (
          <div key={`${it.label}-${i}`} className="lib-barlist__row">
            {label}{fill}{value}
          </div>
        )
      })}
    </div>
  )
}
