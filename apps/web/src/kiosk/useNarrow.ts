import { useEffect, useState } from 'react'

// True below `px` wide. Without matchMedia (jsdom, very old WebViews) it reads as wide.
export function useNarrow(px = 900): boolean {
  const query = `(max-width: ${px - 1}px)`
  const read = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches
  const [narrow, setNarrow] = useState(read)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia(query)
    const on = () => setNarrow(mq.matches)
    on()
    mq.addEventListener?.('change', on)
    return () => mq.removeEventListener?.('change', on)
  }, [query])
  return narrow
}
