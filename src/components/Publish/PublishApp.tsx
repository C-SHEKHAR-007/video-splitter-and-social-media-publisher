import type { ReactNode } from 'react'
import { Activity, BarChart3, CalendarDays, Cog, Gauge, Library, ListChecks, ListTodo } from 'lucide-react'
import { usePublishStore, type PublishScreen } from '@/store/publishStore'
import { ActivityScreen } from './ActivityScreen'
import { AnalyticsScreen } from './AnalyticsScreen'
import { CalendarScreen } from './CalendarScreen'
import { FacebookScreen } from './FacebookScreen'
import { HomeScreen } from './HomeScreen'
import { InstagramScreen } from './InstagramScreen'
import { JobsScreen } from './JobsScreen'
import { LibraryScreen } from './LibraryScreen'
import { SettingsScreen } from './SettingsScreen'
import { PlatformMark } from './ui'

const NAV: Array<{ screen: PublishScreen; label: string; icon: ReactNode }> = [
  { screen: 'home', label: 'Home', icon: <Gauge size={16} /> },
  { screen: 'facebook', label: 'Facebook', icon: <PlatformMark platform="facebook" size={15} /> },
  { screen: 'instagram', label: 'Instagram', icon: <PlatformMark platform="instagram" size={15} /> },
  { screen: 'queue', label: 'Queue', icon: <ListTodo size={16} /> },
  { screen: 'library', label: 'Library', icon: <Library size={16} /> },
  { screen: 'calendar', label: 'Calendar', icon: <CalendarDays size={16} /> },
  { screen: 'jobs', label: 'Jobs', icon: <ListChecks size={16} /> },
  { screen: 'activity', label: 'Activity', icon: <Activity size={16} /> },
  { screen: 'analytics', label: 'Analytics', icon: <BarChart3 size={16} /> },
  { screen: 'settings', label: 'Settings', icon: <Cog size={16} /> },
]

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

  return (
    <div className="grid min-h-0 grid-cols-[200px_minmax(0,1fr)]" data-testid="publish-app">
      <nav
        className="flex min-h-0 flex-col gap-0.5 border-r border-line bg-panel px-2 py-3"
        aria-label="Publish"
      >
        {NAV.map((n) => {
          const badge =
            n.screen === 'home'
              ? attention
              : n.screen === 'jobs'
                ? running
                : n.screen === 'queue'
                  ? failing
                  : 0
          return (
            <button
              key={n.screen}
              type="button"
              data-testid={`publish-nav-${n.screen}`}
              aria-current={screen === n.screen ? 'page' : undefined}
              onClick={() => go(n.screen)}
              className={`flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-left transition ${
                screen === n.screen
                  ? 'bg-accent-soft text-fg shadow-[inset_2px_0_0_var(--color-brand-azure)]'
                  : 'text-muted hover:bg-raised hover:text-fg'
              }`}
            >
              {n.icon}
              <span className="flex-1">{n.label}</span>
              {badge > 0 && (
                <span className="rounded-full bg-raised px-1.5 text-[11px] tabular-nums text-fg">
                  {badge}
                </span>
              )}
            </button>
          )
        })}
      </nav>
      <div className="relative min-h-0 overflow-y-auto bg-[radial-gradient(1200px_500px_at_80%_-10%,rgba(39,110,253,0.10),transparent)]">
        <div className="mx-auto max-w-[1280px] px-6 py-5">
          {screen === 'home' && <HomeScreen />}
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
    </div>
  )
}
