import { useEffect, useState } from 'react'
import { platform } from '@/platform'

const cache = new Map<string, Promise<string>>()
let active = 0
const queue: (() => void)[] = []

/** At most two ffmpeg thumbnail jobs at once. */
function limited<T>(task: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const run = () => {
      active++
      task()
        .then(resolve, reject)
        .finally(() => {
          active--
          queue.shift()?.()
        })
    }
    if (active < 2) run()
    else queue.push(run)
  })
}

export function useThumbnail(path: string, timeSec: number, width = 160): string | null {
  const key = `${path}|${timeSec.toFixed(2)}|${width}`
  const [loaded, setLoaded] = useState<{ key: string; url: string } | null>(null)

  useEffect(() => {
    let live = true
    let pending = cache.get(key)
    if (!pending) {
      pending = limited(() => platform.thumbnail(path, timeSec, width))
      cache.set(key, pending)
      pending.catch(() => cache.delete(key))
    }
    pending.then((url) => live && setLoaded({ key, url })).catch(() => {})
    return () => {
      live = false
    }
  }, [key, path, timeSec, width])

  return loaded?.key === key ? loaded.url : null
}
