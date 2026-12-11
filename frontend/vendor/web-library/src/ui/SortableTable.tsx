import { useMemo, useState, type ReactNode } from 'react'

/** Which way a column is ordered. */
export type SortDirection = 'asc' | 'desc'

/** Which column the table is ordered by, and which way. */
export interface TableSort {
  key: string
  direction: SortDirection
}

/** One column: its heading, how to draw a cell, and what to order it by. */
export interface SortableColumn<T> {
  /** Stable identity of the column, and the value used in `TableSort.key`. */
  key: string
  /** Heading text. Doubles as the button label when the column sorts. */
  header: ReactNode
  /** Cell content for one row. */
  cell: (row: T) => ReactNode
  /**
   * The value this column orders by. Strings compare with `localeCompare`, numbers
   * numerically. Omit it and the column has no button and cannot be ordered by — the
   * right choice for a column of controls or a purely decorative one.
   */
  sortValue?: (row: T) => string | number
  /** Track width in the CSS grid template. Default `1fr`. */
  width?: string
  /** Right-aligns the column, which is what numbers want. Default `left`. */
  align?: 'left' | 'right'
  /**
   * Direction a first click on this column starts from. Defaults to `desc` for numeric
   * columns and `asc` for text, matching how each is usually read: biggest first for a
   * measurement, A to Z for a name.
   */
  initialDirection?: SortDirection
  /** Extra class on this column's header and cells. */
  className?: string
}

export interface SortableTableProps<T> {
  /** The rows, in whatever order the caller holds them. The table orders its own copy. */
  rows: T[]
  /** Column definitions, left to right. */
  columns: SortableColumn<T>[]
  /** Stable React key for a row. */
  rowKey: (row: T) => string | number
  /** Column and direction the table starts on. Defaults to the first sortable column. */
  defaultSort?: TableSort
  /** Called whenever the reader changes the ordering. */
  onSortChange?: (sort: TableSort) => void
  /**
   * Order supplied from outside. Pass it to drive the table from your own state; leave it
   * out and the table keeps its own.
   */
  sort?: TableSort
  /** Shown in place of the rows when there are none. */
  empty?: ReactNode
  /** Extra attributes on a row's element, such as a title or a click handler. */
  rowProps?: (row: T) => {
    title?: string
    /** Makes the row interactive: focusable, and Enter or Space also calls it. */
    onClick?: () => void
    className?: string
    /** Marks the row as the current selection (aria-selected + `is-selected` class). */
    selected?: boolean
  }
  className?: string
}

/**
 * A table whose headings order it. Clicking a heading orders by that column; clicking the
 * heading it is already ordered by reverses the direction.
 *
 * The component holds ordering only. Everything the reader sees comes from the caller's
 * `cell` functions, and every measurement is a `--lib-table-*` token, so a dense telemetry
 * board and a roomy admin list are the same component with different values. Set
 * `--lib-table-row-grow` to `1` where the rows should share a fixed height between them
 * rather than each keeping its own.
 *
 * Ordering is by `sortValue` with the row's key as the final tie-break, so rows holding
 * equal values (a screenful of processes all at 0.0%) keep a settled order instead of
 * shuffling every time the caller hands over a fresh list.
 *
 * Styled by styles/sortabletable.css (`lib-table__*`).
 */
export function SortableTable<T>({
  rows, columns, rowKey, defaultSort, onSortChange, sort: controlledSort, empty, rowProps, className,
}: SortableTableProps<T>) {
  const firstSortable = columns.find(c => c.sortValue !== undefined)
  const [ownSort, setOwnSort] = useState<TableSort>(
    defaultSort ?? {
      key: firstSortable?.key ?? '',
      direction: directionFor(firstSortable, rows),
    },
  )
  const sort = controlledSort ?? ownSort

  function activate(column: SortableColumn<T>) {
    if (column.sortValue === undefined) return
    const next: TableSort = sort.key === column.key
      ? { key: column.key, direction: sort.direction === 'asc' ? 'desc' : 'asc' }
      : { key: column.key, direction: directionFor(column, rows) }
    if (controlledSort === undefined) setOwnSort(next)
    onSortChange?.(next)
  }

  const template = columns.map(c => c.width ?? '1fr').join(' ')

  const ordered = useMemo(() => {
    const column = columns.find(c => c.key === sort.key)
    const value = column?.sortValue
    if (value === undefined) return rows
    const factor = sort.direction === 'asc' ? 1 : -1
    return [...rows].sort((a, b) => {
      const av = value(a)
      const bv = value(b)
      const d = typeof av === 'string' && typeof bv === 'string'
        ? av.localeCompare(bv)
        : Number(av) - Number(bv)
      if (d !== 0) return d * factor
      // Equal values keep a fixed order rather than following the caller's list, which
      // may well arrive in a different order on the next update.
      const ak = rowKey(a)
      const bk = rowKey(b)
      return ak < bk ? -1 : ak > bk ? 1 : 0
    })
  }, [rows, columns, sort, rowKey])

  return (
    <div className={['lib-table', className].filter(Boolean).join(' ')} role="table">
      <div className="lib-table__head" role="row" style={{ gridTemplateColumns: template }}>
        {columns.map(column => {
          const sortable = column.sortValue !== undefined
          const active = sortable && sort.key === column.key
          return (
            <div
              key={column.key}
              role="columnheader"
              aria-sort={active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : undefined}
              className={[
                'lib-table__th',
                column.align === 'right' && 'lib-table__th--right',
                active && 'lib-table__th--sorted',
                column.className,
              ].filter(Boolean).join(' ')}
            >
              {sortable ? (
                <button type="button" className="lib-table__sort" onClick={() => activate(column)}>
                  <span className="lib-table__label">{column.header}</span>
                  {/* Held in the layout on every sortable column, shown only on the active
                      one, so the headings do not shift sideways as the reader clicks. */}
                  <span className="lib-table__caret" aria-hidden="true">
                    {active ? (sort.direction === 'asc' ? '▲' : '▼') : '▾'}
                  </span>
                </button>
              ) : (
                <span className="lib-table__label">{column.header}</span>
              )}
            </div>
          )
        })}
      </div>

      {ordered.length === 0 && empty !== undefined ? (
        <div className="lib-table__empty">{empty}</div>
      ) : (
        <div className="lib-table__body">
          {ordered.map(row => {
            const extra = rowProps?.(row)
            return (
              <div
                key={rowKey(row)}
                role="row"
                title={extra?.title}
                onClick={extra?.onClick}
                tabIndex={extra?.onClick !== undefined ? 0 : undefined}
                onKeyDown={extra?.onClick === undefined ? undefined : e => {
                  if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
                  e.preventDefault()
                  extra.onClick!()
                }}
                aria-selected={extra?.selected}
                className={['lib-table__row', extra?.onClick !== undefined && 'lib-table__row--interactive',
                  extra?.selected && 'is-selected', extra?.className]
                  .filter(Boolean).join(' ')}
                style={{ gridTemplateColumns: template }}
              >
                {columns.map(column => (
                  <span
                    key={column.key}
                    role="cell"
                    className={['lib-table__cell', column.align === 'right' && 'lib-table__cell--right', column.className]
                      .filter(Boolean).join(' ')}
                  >
                    {column.cell(row)}
                  </span>
                ))}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

/**
 * A measurement reads biggest-first, a name reads A to Z. Which one a column holds is read
 * off a row rather than declared, so a caller only states `initialDirection` where it wants
 * the other one.
 */
function directionFor<T>(column: SortableColumn<T> | undefined, rows: T[]): SortDirection {
  if (column?.initialDirection !== undefined) return column.initialDirection
  if (column?.sortValue === undefined || rows.length === 0) return 'desc'
  return typeof column.sortValue(rows[0]) === 'string' ? 'asc' : 'desc'
}
