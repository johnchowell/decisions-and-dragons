import { useEffect, useState } from 'react'

/**
 * Subscribe to a CSS media query and re-render when it starts/stops matching.
 * Handy for responsive branches in logic (e.g. showing a modal on phones vs a
 * side panel on desktop): `const isMobile = useMediaQuery('(max-width: 760px)')`.
 * SSR-safe (returns false until mounted).
 */
export function useMediaQuery(query: string): boolean {
  const [match, setMatch] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(query).matches
  )
  useEffect(() => {
    const mq = window.matchMedia(query)
    const onChange = () => setMatch(mq.matches)
    onChange()
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [query])
  return match
}
