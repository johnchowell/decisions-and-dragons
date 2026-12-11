import { createContext, useCallback, useContext, useState } from 'react'
import type { ReactNode } from 'react'

/** Toast severity — selects the lib-toast--<kind> style. */
export type ToastKind = 'ok' | 'err' | 'info'

interface Toast {
  id: number
  msg: string
  kind: ToastKind
}

const ToastCtx = createContext<(msg: string, kind?: ToastKind) => void>(() => {})

/** `const toast = useToast(); toast('Saved', 'ok')` */
export const useToast = () => useContext(ToastCtx)

/**
 * Bottom-center toast stack (extracted from tabletopdlc). Toasts auto-dismiss
 * after `duration` ms. Styled by styles/ui.css (`lib-toast*`).
 */
export function ToastProvider({ children, duration = 2600 }: { children: ReactNode; duration?: number }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const push = useCallback((msg: string, kind: ToastKind = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000)
    setToasts((t) => [...t, { id, msg, kind }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), duration)
  }, [duration])
  return (
    <ToastCtx.Provider value={push}>
      {children}
      {toasts.map((t, i) => (
        <div key={t.id} className={`lib-toast lib-toast--${t.kind}`} style={{ bottom: 20 + i * 52 }} role="status">
          {t.msg}
        </div>
      ))}
    </ToastCtx.Provider>
  )
}
