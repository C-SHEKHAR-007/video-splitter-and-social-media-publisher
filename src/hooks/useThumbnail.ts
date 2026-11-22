import { useEffect, useState } from 'react'
import { platform } from '@/platform'

interface Job {
  run: () => void
  started: boolean
}

interface Entry {
  promise: Promise<string>
  job: Job
  priority: 'high' | 'low'
  /** Tiles showing it now. */
  users: number
}

const cache = new Map<string, Entry>()
let active = 0
const high: Job[] = []
const low: Job[] = []
/** While a split or the playhead is dragged, filmstrip tiles wait so the drag stays smooth. */
let lowPaused = false

function next(): void {
  while (active < 3) {
    const job = high.shift() ?? (lowPaused ? undefined : low.shift())
    if (!job) return
    job.started = true
    job.run()
  }
}

/** At most three ffmpeg thumbnail jobs at once; part cards (high) go before filmstrip tiles (low). */
function queue(
  task: () => Promise<string>,
  priority: 'high' | 'low',
): { promise: Promise<string>; job: Job } {
  let job!: Job
  const promise = new Promise<string>((resolve, reject) => {
    job = {
      started: false,
      run: () => {
        active++
        task()
          .then(resolve, reject)
          .finally(() => {
            active--
            next()
          })
      },
    }
  })
  ;(priority === 'high' ? high : low).push(job)
  next()
  return { promise, job }
}

/** Holds filmstrip thumbnails back while something is dragged on the timeline (PLAN rev 22). */
export function pauseFilmstrip(paused: boolean): void {
  lowPaused = paused
  if (!paused) next()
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
    let entry = cache.get(key)
    if (!entry) {
      const { promise, job } = queue(() => platform.thumbnail(path, timeSec, width), priority)
      entry = { promise, job, priority, users: 0 }
      cache.set(key, entry)
      const created = entry
      promise.catch(() => cache.get(key) === created && cache.delete(key))
    }
    const mine = entry
    mine.users++
    mine.promise.then((url) => live && setLoaded({ key, url })).catch(() => {})
    return () => {
      live = false
      mine.users--
      // Scrolled away (or zoomed) before its turn: drop it; it is asked for again if it comes back.
      if (mine.users === 0 && !mine.job.started) {
        const q = mine.priority === 'high' ? high : low
        const i = q.indexOf(mine.job)
        if (i >= 0) q.splice(i, 1)
        if (cache.get(key) === mine) cache.delete(key)
      }
    }
  }, [key, path, timeSec, width, priority])

  return loaded?.key === key ? loaded.url : null
}
