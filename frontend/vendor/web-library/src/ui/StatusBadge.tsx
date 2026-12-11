import type { ReactNode } from 'react'

/** Badge color intent — selects the lib-badge--<tone> style. 'info' is the neutral-blue
 *  marker tone: BETA, NEW, PREVIEW, anything that labels rather than warns. */
export type BadgeTone = 'ok' | 'warn' | 'info' | 'danger' | 'neutral'

/** Props for the status label badge. */
export interface StatusBadgeProps {
  /** Color intent. Default 'neutral'. */
  tone?: BadgeTone
  children: ReactNode
  /** Render as a clickable filter badge. */
  onClick?: () => void
  /** Highlight (e.g. the active filter). */
  active?: boolean
  className?: string
}

/**
 * Small status label (extracted from shadowprecision's StockBadge / filter
 * badges). Styled by styles/ui.css (`lib-badge*`).
 */
export function StatusBadge({ tone = 'neutral', children, onClick, active, className }: StatusBadgeProps) {
  const cls = [
    'lib-badge',
    `lib-badge--${tone}`,
    active ? 'is-active' : '',
    className,
  ].filter(Boolean).join(' ')
  if (onClick) {
    return <button type="button" className={cls} onClick={onClick}>{children}</button>
  }
  return <span className={cls}>{children}</span>
}

/** Props for the inventory badge. */
export interface StockBadgeProps {
  /** Units on hand; <= 0 shows the out-of-stock state. */
  stock: number
  /** Threshold at or below which the low-stock warning shows. Default 5. */
  lowStockAt?: number
  /** Override the three state labels (e.g. for i18n). */
  labels?: { in: string; low: (stock: number) => string; out: string }
  className?: string
}

const STOCK_LABELS = {
  in: 'In stock',
  low: (stock: number) => `Low stock (${stock})`,
  out: 'Out of stock',
}

/** Inventory-level badge: ok / warn / danger by stock count. */
export function StockBadge({ stock, lowStockAt = 5, labels = STOCK_LABELS, className }: StockBadgeProps) {
  if (stock <= 0) return <StatusBadge tone="danger" className={className}>{labels.out}</StatusBadge>
  if (stock <= lowStockAt) return <StatusBadge tone="warn" className={className}>{labels.low(stock)}</StatusBadge>
  return <StatusBadge tone="ok" className={className}>{labels.in}</StatusBadge>
}
