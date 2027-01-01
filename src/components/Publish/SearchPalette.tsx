import { useEffect, useMemo, useRef, useState } from 'react'
import { Film, Layers, Search, SquareArrowOutUpRight } from 'lucide-react'
import type { SearchResults } from '@shared/publishing'
import { errorText, pub, usePublishStore, type PublishScreen } from '@/store/publishStore'
import { Portal } from '../ui/Portal'
import { StateBadge } from './ui'

/*
 * One search box for Publish (Ctrl+K or /): screens, videos (episode name, file name, caption,
 * hashtags) and series. Arrows move, Enter opens, Escape closes (PLAN rev 21).
 */

const SCREENS: Array<{ screen: PublishScreen; name: string; words: string }> = [
  { screen: 'home', name: 'Home', words: 'home attention next' },
  { screen: 'queue', name: 'Queue', words: 'queue planned videos' },
  { screen: 'calendar', name: 'Calendar', words: 'calendar dates times' },
  { screen: 'series', name: 'Series', words: 'series episodes story' },
  { screen: 'library', name: 'Library', words: 'library all videos add' },
  { screen: 'facebook', name: 'Facebook', words: 'facebook page connect' },
  { screen: 'instagram', name: 'Instagram', words: 'instagram connect storage' },
  { screen: 'analytics', name: 'Analytics', words: 'analytics views insights best times' },
  { screen: 'jobs', name: 'Jobs', words: 'jobs running failed' },
  { screen: 'activity', name: 'Activity', words: 'activity history log' },
  { screen: 'settings', name: 'Settings', words: 'settings backups notifications templates' },
]

const EMPTY: SearchResults = { videos: [], series: [] }

type Item =
  | { kind: 'screen'; key: string; screen: PublishScreen; name: string }
  | { kind: 'video'; key: string; video: SearchResults['videos'][number] }
  | { kind: 'series'; key: string; series: SearchResults['series'][number] }

export function SearchPalette({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('')
  // With the query they answer: Enter never opens a result of an earlier one.
  const [results, setResults] = useState<{ q: string; r: SearchResults }>({ q: '', r: EMPTY })
  const [enterFor, setEnterFor] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [active, setActive] = useState(0)
  const seq = useRef(0)
  const listRef = useRef<HTMLUListElement>(null)
  const go = usePublishStore((s) => s.go)
  const openVideo = usePublishStore((s) => s.openVideo)
  const openSeries = usePublishStore((s) => s.openSeries)

  // Debounced; a slower, older answer never replaces a newer one.
  useEffect(() => {
    const n = ++seq.current
    const query = q.trim()
    if (!query) return
    const t = setTimeout(() => {
      pub('search', { q: query })
        .then((r) => {
          if (n === seq.current) {
            setResults({ q: query, r })
            setError(null)
          }
        })
        .catch((err: unknown) => n === seq.current && setError(errorText(err)))
    }, 120)
    return () => clearTimeout(t)
  }, [q])

  // Results belong to a query; with none, only screens show.
  const shown = q.trim() ? results.r : EMPTY
  const fresh = results.q === q.trim()
  const items = useMemo<Item[]>(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    const screens = SCREENS.filter(
      (s) => !words.length || words.every((w) => `${s.name} ${s.words}`.toLowerCase().includes(w)),
    ).slice(0, words.length ? 4 : SCREENS.length)
    return [
      ...screens.map((s) => ({
        kind: 'screen' as const,
        key: `s:${s.screen}`,
        screen: s.screen,
        name: s.name,
      })),
      ...shown.series.map((s) => ({ kind: 'series' as const, key: `r:${s.key}`, series: s })),
      ...shown.videos.map((v) => ({ kind: 'video' as const, key: `v:${v.id}`, video: v })),
    ]
  }, [q, shown])
  const current = Math.min(active, Math.max(0, items.length - 1))

  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [current])

  const choose = (it: Item | undefined) => {
    if (!it) return
    onClose()
    if (it.kind === 'screen') go(it.screen)
    else if (it.kind === 'series') openSeries(it.series.key)
    else openVideo(it.video.id)
  }

  // Enter pressed before the answer was in: opens the first result once it is.
  const chooseRef = useRef(choose)
  useEffect(() => {
    chooseRef.current = choose
  })
  useEffect(() => {
    if (enterFor === null || !fresh) return
    if (enterFor === results.q) chooseRef.current(items[0])
  }, [enterFor, fresh, results.q, items])

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive(Math.min(items.length - 1, current + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive(Math.max(0, current - 1))
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      if (fresh || !q.trim() || items[current]?.kind === 'screen') choose(items[current])
      else setEnterFor(q.trim())
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onClose()
    }
  }

  return (
    <Portal>
      <div
        className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh]"
        data-testid="search-palette"
      >
        <div className="absolute inset-0 animate-overlay-in bg-scrim/60 backdrop-blur-sm" onClick={onClose} />
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Search"
          className="relative flex max-h-[70vh] w-[640px] max-w-[calc(100vw-32px)] animate-dialog-in flex-col rounded-xl border border-line/80 bg-panel shadow-2xl shadow-shade/60"
        >
          <div className="flex items-center gap-2 border-b border-line/70 px-3">
            <Search size={16} className="shrink-0 text-muted" />
            <input
              autoFocus
              data-testid="search-input"
              aria-label="Search videos, episodes, series and screens"
              placeholder="Search videos, episodes, series… or a screen"
              className="h-12 min-w-0 flex-1 bg-transparent text-[14px] text-fg outline-none placeholder:text-faint"
              value={q}
              onChange={(e) => {
                setQ(e.target.value)
                setEnterFor(null)
                setActive(0)
              }}
              onKeyDown={onKey}
            />
            <kbd className="rounded border border-line px-1.5 text-[11px] text-faint">Esc</kbd>
          </div>
          {error && <p className="px-3 py-2 text-[12px] text-danger">{error}</p>}
          <ul
            ref={listRef}
            className="min-h-0 flex-1 overflow-y-auto p-1.5"
            role="listbox"
            aria-label="Results"
          >
            {items.map((it, i) => (
              <li
                key={it.key}
                role="option"
                aria-selected={i === current}
                data-active={i === current}
                data-testid={`search-${it.kind}`}
                className={`flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 ${
                  i === current ? 'bg-accent/15' : 'hover:bg-fg/[0.04]'
                }`}
                onMouseMove={() => i !== current && setActive(i)}
                onClick={() => choose(it)}
              >
                {it.kind === 'screen' && (
                  <>
                    <SquareArrowOutUpRight size={14} className="shrink-0 text-muted" />
                    <span className="flex-1">{it.name}</span>
                    <span className="text-[11px] text-faint">Screen</span>
                  </>
                )}
                {it.kind === 'series' && (
                  <>
                    <Layers size={14} className="shrink-0 text-accent-fg" />
                    <span className="min-w-0 flex-1 truncate">{it.series.name}</span>
                    <span className="text-[11px] text-faint">Series · {it.series.episodes} episodes</span>
                  </>
                )}
                {it.kind === 'video' && (
                  <>
                    <Film size={14} className="shrink-0 text-muted" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{it.video.label ?? it.video.filename}</span>
                      <span className="block truncate text-[11.5px] text-faint">
                        {it.video.label ? `${it.video.filename} · ` : ''}
                        {it.video.caption ?? 'no caption'}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1">
                      <StateBadge state={it.video.state} platform="facebook" />
                      {it.video.instagramState && (
                        <StateBadge state={it.video.instagramState} platform="instagram" />
                      )}
                    </span>
                  </>
                )}
              </li>
            ))}
            {q.trim() && !items.length && !error && (
              <li className="px-3 py-6 text-center text-muted" data-testid="search-empty">
                Nothing matches “{q.trim()}”.
              </li>
            )}
          </ul>
          <p className="border-t border-line/70 px-3 py-1.5 text-[11px] text-faint">
            ↑ ↓ to move · Enter to open · words can be in any order (“kismat 7”)
          </p>
        </div>
      </div>
    </Portal>
  )
}
