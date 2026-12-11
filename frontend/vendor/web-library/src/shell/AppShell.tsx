import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Icon } from '../ui/Icon'
import type { IconName } from '../ui/Icon'

/** One entry in the shell navigation. */
export interface AppShellNavItem {
  /** Stable key for the item. It is compared against `active` and passed to `onNavigate`. */
  id: string
  /** Visible text of the item. It is also the accessible name when the rail is collapsed. */
  label: string
  /**
   * Optional library icon drawn before the label. No icon is drawn when this is absent.
   * Give every item an icon when the rail can collapse: the label hides on the icon rail.
   */
  icon?: IconName
  /** Optional count or tag drawn after the label, for example an error total. Default none. */
  badge?: ReactNode
  /** Optional native tooltip for the button. Default none. */
  title?: string
}

/** Health of the status line. Only 'ok' pulses. */
export type AppShellStatusTone = 'ok' | 'warn' | 'down' | 'idle'

/** The dot and text at the foot of the rail, for example "port 911 - online". */
export interface AppShellStatus {
  /** Text next to the dot. */
  label: ReactNode
  /** Colour of the dot. Only 'ok' pulses. Default 'ok'. */
  tone?: AppShellStatusTone
}

export interface AppShellProps {
  /** Navigation items, in the order they are shown. */
  nav: readonly AppShellNavItem[]
  /** `id` of the item that is open now. */
  active: string
  /** Called with the `id` of the item the user selects. */
  onNavigate: (id: string) => void
  /**
   * Content of the brand block. It replaces the default mark completely.
   * Default: the mark built from `brandLabel`, or nothing when there is no `brandLabel`.
   */
  brand?: ReactNode
  /**
   * Text of the default mark: an accent square plus this word. It is ignored when
   * `brand` is given. Default none.
   */
  brandLabel?: string
  /**
   * Left side of the top bar. Default: the label of the active nav item. Pass `null`
   * to keep the slot empty.
   */
  title?: ReactNode
  /** Small text after the title, for example a tagline. Default none. */
  subtitle?: ReactNode
  /** Right side of the top bar: clocks, buttons, a theme switch. Default none. */
  topbarRight?: ReactNode
  /**
   * Dot and text at the foot of the rail. In the 'topbar' variant it goes in the bar,
   * before `topbarRight`. Default none.
   */
  status?: AppShellStatus
  /**
   * Collapse the rail to icons only. Give this prop to control the state yourself.
   * Leave it out and the shell keeps its own state, which starts expanded.
   * A window narrower than 680px always collapses the rail, whatever this prop says.
   * Default false.
   */
  collapsed?: boolean
  /**
   * Called with the new collapsed state when the user clicks the rail toggle.
   * The toggle button only appears when you give this callback, so a shell without
   * it looks exactly like the plain console rail.
   */
  onCollapsedChange?: (collapsed: boolean) => void
  /**
   * 'sidebar' puts the nav in a vertical rail beside a top bar. 'topbar' puts the nav
   * in one horizontal bar and drops the rail. Default 'sidebar'.
   */
  variant?: 'sidebar' | 'topbar'
  /** Extra class names for the root element. */
  className?: string
  /** Body of the active view. It is the only part of the shell that scrolls. */
  children: ReactNode
}

let shellSeq = 0

/**
 * Application shell for an operations console: a fixed navigation rail, a top bar,
 * and one scrolling content well.
 *
 * The layout is a CSS grid. In the 'sidebar' variant the rail spans both rows, the
 * top bar sits to its right, and the main region takes the rest. Only the main region
 * scrolls, so the page never gets two scrollbars. Below 680px the rail drops to an
 * icon strip and the labels, brand text and status text hide.
 *
 * The nav is a real tablist: arrow keys, Home and End move focus between the tabs,
 * and Enter or Space opens the focused one. Only one tab is in the tab order at a
 * time (a roving tabindex), so one Tab press leaves the nav and reaches the content.
 *
 * All appearance comes from styles/appshell.css (`lib-shell__*`).
 */
export function AppShell({
  nav,
  active,
  onNavigate,
  brand,
  brandLabel,
  title,
  subtitle,
  topbarRight,
  status,
  collapsed,
  onCollapsedChange,
  variant = 'sidebar',
  className,
  children,
}: AppShellProps) {
  // useId() gives a value with characters that are not safe in a CSS selector, so the
  // ids are built from a plain counter instead. They only have to be unique in the page.
  const [uid] = useState(() => `lib-shell-${++shellSeq}`)
  const panelId = `${uid}-panel`
  const tabId = (id: string) => `${uid}-tab-${id}`

  // Roving tabindex. The focused tab and the open tab are separate, so an arrow key
  // moves focus without opening a heavy view. The user opens it with Enter or Space.
  const [focusId, setFocusId] = useState(active)
  const [seenActive, setSeenActive] = useState(active)
  if (seenActive !== active) {
    setSeenActive(active)
    setFocusId(active)
  }
  const roving = nav.some((n) => n.id === focusId) ? focusId : active

  const buttons = useRef(new Map<string, HTMLButtonElement | null>())

  const [selfCollapsed, setSelfCollapsed] = useState(false)
  const isCollapsed = collapsed ?? selfCollapsed
  const toggleCollapsed = () => {
    const next = !isCollapsed
    if (collapsed === undefined) setSelfCollapsed(next)
    onCollapsedChange?.(next)
  }

  const focusAt = (index: number) => {
    const item = nav[index]
    if (!item) return
    setFocusId(item.id)
    buttons.current.get(item.id)?.focus()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (nav.length === 0) return
    const from = nav.findIndex((n) => n.id === roving)
    if (from < 0) return
    let next: number
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowRight':
        next = (from + 1) % nav.length
        break
      case 'ArrowUp':
      case 'ArrowLeft':
        next = (from - 1 + nav.length) % nav.length
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = nav.length - 1
        break
      default:
        return
    }
    event.preventDefault()
    focusAt(next)
  }

  const activeItem = nav.find((n) => n.id === active)
  const brandNode =
    brand ??
    (brandLabel ? (
      <>
        <span className="lib-shell__logo" aria-hidden="true" />
        <b>{brandLabel}</b>
      </>
    ) : null)

  const navList = (
    <nav
      className="lib-shell__nav"
      role="tablist"
      aria-orientation={variant === 'topbar' ? 'horizontal' : 'vertical'}
      onKeyDown={onKeyDown}
    >
      {nav.map((item) => {
        const isActive = item.id === active
        return (
          <button
            key={item.id}
            ref={(el) => {
              buttons.current.set(item.id, el)
            }}
            type="button"
            role="tab"
            id={tabId(item.id)}
            aria-selected={isActive}
            aria-controls={panelId}
            // The label is hidden in the collapsed rail, so name the button here too.
            aria-label={item.label}
            title={item.title}
            tabIndex={item.id === roving ? 0 : -1}
            className={`lib-shell__navbtn${isActive ? ' is-active' : ''}`}
            onClick={() => {
              setFocusId(item.id)
              onNavigate(item.id)
            }}
          >
            {item.icon ? <Icon name={item.icon} size={15} /> : null}
            <span className="lib-shell__navlabel">{item.label}</span>
            {item.badge !== undefined && item.badge !== null ? (
              <span className="lib-shell__badge">{item.badge}</span>
            ) : null}
          </button>
        )
      })}
    </nav>
  )

  const statusLine = status ? (
    <div className="lib-shell__foot">
      <span
        className={`lib-shell__dot lib-shell__dot--${status.tone ?? 'ok'}`}
        aria-hidden="true"
      />
      {status.label}
    </div>
  ) : null

  const main = (
    <main
      className="lib-shell__main"
      id={panelId}
      role="tabpanel"
      aria-labelledby={activeItem ? tabId(activeItem.id) : undefined}
      // The well scrolls, so it must be reachable by keyboard on its own.
      tabIndex={0}
    >
      {children}
    </main>
  )

  const root = [
    'lib-shell',
    `lib-shell--${variant}`,
    isCollapsed ? 'lib-shell--collapsed' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ')

  if (variant === 'topbar') {
    return (
      <div className={root}>
        <header className="lib-shell__topbar">
          {brandNode ? <div className="lib-shell__brand">{brandNode}</div> : null}
          {title !== undefined ? <span className="lib-shell__title">{title}</span> : null}
          {subtitle !== undefined ? <span className="lib-shell__sub">{subtitle}</span> : null}
          {navList}
          <span className="lib-shell__spacer" />
          {statusLine}
          {topbarRight}
        </header>
        {main}
      </div>
    )
  }

  return (
    <div className={root}>
      <aside className="lib-shell__side">
        <div className="lib-shell__brand">
          {brandNode}
          {onCollapsedChange ? (
            <button
              type="button"
              className="lib-shell__collapse"
              aria-expanded={!isCollapsed}
              aria-label={isCollapsed ? 'Expand the sidebar' : 'Collapse the sidebar'}
              onClick={toggleCollapsed}
            >
              <Icon name="chevronRight" size={14} />
            </button>
          ) : null}
        </div>
        {navList}
        {statusLine}
      </aside>

      <header className="lib-shell__topbar">
        <span className="lib-shell__title">{title !== undefined ? title : activeItem?.label}</span>
        {subtitle !== undefined ? <span className="lib-shell__sub">{subtitle}</span> : null}
        <span className="lib-shell__spacer" />
        {topbarRight}
      </header>

      {main}
    </div>
  )
}
