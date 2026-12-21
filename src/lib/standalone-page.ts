import { useLayoutEffect } from 'react'

/** Marks the document while a full-page app is open, so the site's own chrome (the bottom ribbon with the music player) stays out of it. */
export function useStandalonePage() {
  useLayoutEffect(() => {
    const root = document.documentElement
    root.setAttribute('data-standalone', '')
    return () => root.removeAttribute('data-standalone')
  }, [])
}
