import { useEffect, useState } from 'react'

/**
 * What the screen wake lock is currently doing.
 *
 * - `held` — the screen is being kept awake right now.
 * - `idle` — not held, because the page is hidden or the caller turned it off.
 * - `blocked` — the browser refused the request; the next tap or keypress retries.
 * - `unsupported` — no Screen Wake Lock API (Safari before 16.4, older browsers).
 */
export type WakeLockState = 'unsupported' | 'idle' | 'held' | 'blocked'

/**
 * Hold a screen wake lock while the page is visible, the way a video player does
 * during playback — the device stops dimming and never hits its auto-lock. Built
 * for always-on displays: a dashboard on a wall tablet, a kiosk, a now-playing screen.
 *
 * The browser drops the lock every time the page stops being visible and never
 * restores it by itself, so this re-takes it on `visibilitychange`. Some browsers
 * (notably iOS Safari) only grant the lock from a user gesture; when that happens
 * the state goes `blocked` and the first tap or keypress silently retries, so a
 * caller can prompt for one instead of just failing.
 *
 * The lock is released on unmount and whenever `enabled` goes false.
 *
 * @param enabled Whether to hold the lock at all. Default true — pass false to let
 *   the screen sleep normally (a user setting, say) without unmounting the caller.
 * @returns The current {@link WakeLockState}, for showing the user what's going on.
 */
export function useWakeLock(enabled = true): WakeLockState {
  const supported = typeof navigator !== 'undefined' && 'wakeLock' in navigator
  const [state, setState] = useState<WakeLockState>(supported ? 'idle' : 'unsupported')

  useEffect(() => {
    if (!supported) return
    if (!enabled) {
      setState('idle')
      return
    }

    let cancelled = false
    let requesting = false
    let held: WakeLockSentinel | null = null

    const acquire = async () => {
      // The guards matter: visibility and gesture events can fire together, and two
      // in-flight requests would leave a second sentinel with no reference to release.
      if (cancelled || requesting || held !== null) return
      if (document.visibilityState !== 'visible') return

      requesting = true
      try {
        const lock = await navigator.wakeLock.request('screen')
        if (cancelled) {
          void lock.release().catch(() => undefined)
          return
        }
        held = lock
        setState('held')
        lock.addEventListener('release', () => {
          if (held === lock) held = null
          if (!cancelled) setState('idle')
        })
      } catch {
        // NotAllowedError, usually: the browser wants a user gesture first.
        if (!cancelled) setState('blocked')
      } finally {
        requesting = false
      }
    }

    const onVisibility = () => {
      if (document.visibilityState === 'visible') void acquire()
    }
    // Once a lock is held these are no-ops, so there's no need to unregister them.
    const onGesture = () => void acquire()

    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pointerdown', onGesture)
    window.addEventListener('keydown', onGesture)
    void acquire()

    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pointerdown', onGesture)
      window.removeEventListener('keydown', onGesture)
      const lock = held
      held = null
      if (lock) void lock.release().catch(() => undefined)
    }
  }, [supported, enabled])

  return state
}
