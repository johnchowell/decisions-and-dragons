import { createContext, useCallback, useContext, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Modal } from './Modal'

/** Options for a confirmation dialog (a bare string is treated as `message`). */
export interface ConfirmOpts {
  /** Heading; defaults to "Confirm" or "Are you sure?" when danger. */
  title?: string
  /** Body text of the dialog. */
  message: string
  /** Confirm button text; defaults to "Confirm" or "Delete" when danger. */
  confirmLabel?: string
  /** Cancel button text; defaults to "Cancel". */
  cancelLabel?: string
  /** Style the confirm button as destructive. */
  danger?: boolean
}

type ConfirmFn = (opts: ConfirmOpts | string) => Promise<boolean>

const Ctx = createContext<ConfirmFn>(async () => false)

/** Promise-based replacement for window.confirm(): `if (await confirm({...})) { ... }`. */
export const useConfirm = () => useContext(Ctx)

/**
 * Confirmation dialog provider (extracted from tabletopdlc). Enter confirms,
 * Escape/click-outside cancels. Styled by styles/ui.css (`lib-modal*`, `lib-btn*`).
 */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [opts, setOpts] = useState<ConfirmOpts | null>(null)
  const resolver = useRef<((v: boolean) => void) | null>(null)

  const confirm = useCallback<ConfirmFn>((o) => {
    setOpts(typeof o === 'string' ? { message: o } : o)
    return new Promise<boolean>((res) => { resolver.current = res })
  }, [])

  const close = useCallback((v: boolean) => {
    resolver.current?.(v)
    resolver.current = null
    setOpts(null)
  }, [])

  return (
    <Ctx.Provider value={confirm}>
      {children}
      {opts && (
        <Modal
          open
          onClose={() => close(false)}
          title={opts.title ?? (opts.danger ? 'Are you sure?' : 'Confirm')}
        >
          <p className="lib-modal__message">{opts.message}</p>
          <div className="lib-modal__actions" onKeyDown={(e) => { if (e.key === 'Enter') close(true) }}>
            <button type="button" className="lib-btn lib-btn--ghost" onClick={() => close(false)}>
              {opts.cancelLabel ?? 'Cancel'}
            </button>
            <button
              type="button"
              className={`lib-btn ${opts.danger ? 'lib-btn--danger' : 'lib-btn--primary'}`}
              autoFocus
              onClick={() => close(true)}
            >
              {opts.confirmLabel ?? (opts.danger ? 'Delete' : 'Confirm')}
            </button>
          </div>
        </Modal>
      )}
    </Ctx.Provider>
  )
}
