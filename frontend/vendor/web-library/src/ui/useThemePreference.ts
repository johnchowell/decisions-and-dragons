import { useCallback, useEffect, useState } from 'react'

/** Stored preference; 'system' follows prefers-color-scheme live. */
export type ThemePreference = 'light' | 'dark' | 'system'

/** Resolved theme actually in effect. */
export type ResolvedTheme = 'light' | 'dark'

const query = '(prefers-color-scheme: dark)'

function systemTheme(): ResolvedTheme {
  return typeof window !== 'undefined' && window.matchMedia(query).matches ? 'dark' : 'light'
}

/**
 * Light/dark theming via a `data-theme` attribute on <html>, so CSS can switch
 * `--lib-*` (and app) tokens with `[data-theme="dark"]` overrides. Defaults to
 * the OS preference and tracks it live until the user picks explicitly; the
 * explicit choice persists in localStorage. To avoid a flash of the wrong
 * theme, mirror the resolution in an inline <head> script:
 *
 *   document.documentElement.dataset.theme =
 *     localStorage.getItem('theme') ??
 *     (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
 */
export function useThemePreference(
  /** localStorage key that holds the explicit choice. */
  storageKey = 'theme',
  /** Preference used while nothing is stored. 'system' (the default) follows the OS;
   *  'dark' or 'light' fixes a brand default until the user picks. Picking this value
   *  again clears the stored choice. */
  initial: ThemePreference = 'system',
) {
  const [preference, setPreferenceState] = useState<ThemePreference>(() => {
    let stored: string | null = null
    try { stored = localStorage.getItem(storageKey) } catch { /* storage blocked */ }
    return stored === 'light' || stored === 'dark' ? stored : initial
  })
  const [system, setSystem] = useState<ResolvedTheme>(systemTheme)

  useEffect(() => {
    const mq = window.matchMedia(query)
    const onChange = () => setSystem(systemTheme())
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  const resolved: ResolvedTheme = preference === 'system' ? system : preference

  useEffect(() => {
    document.documentElement.dataset.theme = resolved
  }, [resolved])

  const setPreference = useCallback((pref: ThemePreference) => {
    setPreferenceState(pref)
    try {
      if (pref === 'system' || pref === initial) localStorage.removeItem(storageKey)
      else localStorage.setItem(storageKey, pref)
    } catch { /* storage blocked: the choice lasts for this page only */ }
  }, [storageKey, initial])

  return { preference, resolved, setPreference }
}
