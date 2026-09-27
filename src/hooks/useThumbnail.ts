import { useEffect, useState } from 'react'
import { platform } from '@/platform'

const cache = new Map<string, Promise<string>>()
let active = 0
const high: (() => void)[] = []
const low: (() => void)[] = []

/** At most three ffmpeg thumbnail jobs at once; part cards (high) go before filmstrip tiles (low). */
function limited<T>(task: () => Promise<T>, priority: 'high' | 'low'): Promise<T> {
  return new Promise((resolve, reject) => {
    const run = () => {
      active++
      task()
        .then(resolve, reject)
        .finally(() => {
          active--
          ;(high.shift() ?? low.shift())?.()
        })
    }
    if (active < 3) run()
    else (priority === 'high' ? high : low).push(run)
  })
}

export function useThumbnail(
  path: string,
  timeSec: number,
  width = 160,
  priority: 'high' | 'low' = 'high',
): string | null {
  const key = `${path}|${timeSec.toFixed(2)}|${width}`
  const [loaded, setLoaded] = useState<{ key: string; url: string } | null>(null)

  useEffect(() => {
    let live = true
    let pending = cache.get(key)
    if (!pending) {
      pending = limited(() => platform.thumbnail(path, timeSec, width), priority)
      cache.set(key, pending)
      pending.catch(() => cache.delete(key))
    }
    pending.then((url) => live && setLoaded({ key, url })).catch(() => {})
    return () => {
      live = false
    }
  }, [key, path, timeSec, width, priority])

  return loaded?.key === key ? loaded.url : null
}
