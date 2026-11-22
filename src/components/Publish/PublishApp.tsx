import { useCallback, useState, type ReactNode } from 'react'
import {
  Activity,
  BarChart3,
  CalendarDays,
  Cog,
  Gauge,
  Layers,
  Library,
  ListChecks,
  ListTodo,
  Search,
} from 'lucide-react'
import { usePublishShortcuts } from '@/hooks/usePublishShortcuts'
import { usePublishStore, type PublishScreen } from '@/store/publishStore'
import { ActivityScreen } from './ActivityScreen'
import { AnalyticsScreen } from './AnalyticsScreen'
import { CalendarScreen } from './CalendarScreen'
import { FacebookScreen } from './FacebookScreen'
import { HomeScreen } from './HomeScreen'
import { InstagramScreen } from './InstagramScreen'
import { JobsScreen } from './JobsScreen'
import { LibraryScreen } from './LibraryScreen'
import { SearchPalette } from './SearchPalette'
import { SeriesScreen } from './SeriesScreen'
import { SettingsScreen } from './SettingsScreen'
import { PlatformMark } from './ui'

interface NavItem {
  screen: PublishScreen
  label: string
  icon: ReactNode
}

const NAV: Array<{ label?: string; items: NavItem[] }> = [
  { items: [{ screen: 'home', label: 'Home', icon: <Gauge size={16} /> }] },
  {
    label: 'Platforms',
    items: [
      { screen: 'facebook', label: 'Facebook', icon: <PlatformMark platform="facebook" size={15} /> },
      { screen: 'instagram', label: 'Instagram', icon: <PlatformMark platform="instagram" size={15} /> },
    ],
  },
  {
    label: 'Content',
    items: [
      { screen: 'series', label: 'Series', icon: <Layers size={16} /> },
      { screen: 'queue', label: 'Queue', icon: <ListTodo size={16} /> },
      { screen: 'library', label: 'Library', icon: <Library size={16} /> },
      { screen: 'calendar', label: 'Calendar', icon: <CalendarDays size={16} /> },
    ],
  },
  {
    label: 'Insights',
    items: [
      { screen: 'jobs', label: 'Jobs', icon: <ListChecks size={16} /> },
      { screen: 'activity', label: 'Activity', icon: <Activity size={16} /> },
      { screen: 'analytics', label: 'Analytics', icon: <BarChart3 size={16} /> },
    ],
  },
]
const SETTINGS: NavItem = { screen: 'settings', label: 'Settings', icon: <Cog size={16} /> }

/** Publish mode: everything about Facebook and Instagram, next to Studio. */
export function PublishApp() {
  const screen = usePublishStore((s) => s.screen)
  const go = usePublishStore((s) => s.go)
  const attention = usePublishStore(
    (s) => s.overview?.attention.filter((a) => a.severity !== 'info').length ?? 0,
  )
  const failing = usePublishStore(
    (s) => (s.overview?.counts.FAILED ?? 0) + (s.overview?.instagramCounts.FAILED ?? 0),
  )
  const running = usePublishStore(
    (s) => s.jobs.filter((j) => j.status === 'running' || j.status === 'queued').length,
  )
  const badgeFor = (s: PublishScreen) =>
    s === 'home' ? attention : s === 'jobs' ? running : s === 'queue' ? failing : 0
  const [searching, setSearching] = useState(false)
  const openSearch = useCallback(() => setSearching(true), [])
  usePublishShortcuts(openSearch)

  return (
    <div className="grid min-h-0 grid-cols-[200px_minmax(0,1fr)]" data-testid="publish-app">
      <nav
        className="flex min-h-0 flex-col border-r border-line/70 bg-panel/70 px-2.5 py-3 backdrop-blur-xl"
        aria-label="Publish"
      >
        <button
          type="button"
          data-testid="publish-search"
          onClick={openSearch}
          title="Search videos, episodes and series (Ctrl+K or /)"
          className="mb-3 flex h-8 w-full items-center gap-2 rounded-lg border border-line/80 bg-app/40 px-2.5 text-left text-[12.5px] text-faint transition-colors hover:border-faint/60 hover:text-muted"
        >
          <Search size={14} />
          <span className="flex-1">Search…</span>
          <kbd className="rounded border border-line px-1 text-[10px]">Ctrl K</kbd>
        </button>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {NAV.map((section, i) => (
            <div key={i} className={i ? 'mt-4' : ''}>
              {section.label && (
                <p className="px-2.5 pb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-faint">
                  {section.label}
                </p>
              )}
              <div className="grid gap-0.5">
                {section.items.map((n) => (
                  <NavButton
                    key={n.screen}
                    item={n}
                    active={screen === n.screen}
                    badge={badgeFor(n.screen)}
                    go={go}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="mt-2 border-t border-line/60 pt-2">
          <NavButton item={SETTINGS} active={screen === 'settings'} badge={0} go={go} />
        </div>
      </nav>
      <div className="relative min-h-0 overflow-y-auto">
        <div className="mx-auto max-w-[1560px] px-7 py-6">
          {screen === 'home' && <HomeScreen />}
          {screen === 'series' && <SeriesScreen />}
          {screen === 'queue' && <LibraryScreen mode="queue" />}
          {screen === 'library' && <LibraryScreen mode="library" />}
          {screen === 'calendar' && <CalendarScreen />}
          {screen === 'instagram' && <InstagramScreen />}
          {screen === 'jobs' && <JobsScreen />}
          {screen === 'activity' && <ActivityScreen />}
          {screen === 'analytics' && <AnalyticsScreen />}
          {(screen === 'facebook' || screen === 'accounts') && <FacebookScreen />}
          {screen === 'settings' && <SettingsScreen />}
        </div>
      </div>
      {searching && <SearchPalette onClose={() => setSearching(false)} />}
    </div>
  )
}

function NavButton({
  item,
  active,
  badge,
  go,
}: {
  item: NavItem
  active: boolean
  badge: number
  go: (screen: PublishScreen) => void
}) {
  return (
    <button
      type="button"
      data-testid={`publish-nav-${item.screen}`}
      aria-current={active ? 'page' : undefined}
      onClick={() => go(item.screen)}
      className={`flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left transition-all duration-150 ${
        active
          ? 'bg-accent/15 font-medium text-fg shadow-[inset_0_0_0_1px_rgba(139,92,246,0.25)]'
          : 'text-muted hover:bg-fg/[0.05] hover:text-fg'
      }`}
    >
      <span
        className={`inline-flex w-4 justify-center ${active ? 'text-accent drop-shadow-[0_0_6px_rgba(139,92,246,0.7)]' : ''}`}
      >
        {item.icon}
      </span>
      <span className="flex-1">{item.label}</span>
      {badge > 0 && (
        <span
          className={`rounded-full px-1.5 text-[11px] font-medium tabular-nums ${
            active ? 'bg-accent/25 text-accent-fg' : 'bg-fg/[0.07] text-fg'
          }`}
        >
          {badge}
        </span>
      )}
    </button>
  )
}
