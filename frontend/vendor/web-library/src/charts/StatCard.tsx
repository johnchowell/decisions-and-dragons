import type { ReactNode } from 'react'

/** Props for one headline metric card. */
export interface StatCardProps {
  /** Caption under the number (e.g. "Visitors"). */
  label: ReactNode
  /** The headline value itself. */
  value: ReactNode
  className?: string
}

/** Single headline metric (extracted from tabletopdlc's admin stats cards). */
export function StatCard({ label, value, className }: StatCardProps) {
  return (
    <div className={['lib-stat-card', className].filter(Boolean).join(' ')}>
      <div className="lib-stat-card__value">{value}</div>
      <div className="lib-stat-card__label">{label}</div>
    </div>
  )
}

/** Responsive auto-fit grid for StatCards. */
export function StatCardGrid({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={['lib-stat-cards', className].filter(Boolean).join(' ')}>
      {children}
    </div>
  )
}
