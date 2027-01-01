import { app, BrowserWindow, Menu, nativeImage, Tray } from 'electron'
import icon from '../build/icons/32x32.png?asset'
import type { Overview } from '@shared/publishing'
import { openAt } from './openTarget'
import { publisherHost } from './publisherHost'

let tray: Tray | null = null
let refreshTimer: NodeJS.Timeout | null = null

/**
 * The tray icon while publishing runs in the background: live status (next post, uploads today,
 * anything failing) and Open, Open calendar, Retry failed, Pause publishing, Quit.
 */
export function ensureTray(openWindow: () => void): void {
  if (tray) return
  tray = new Tray(nativeImage.createFromPath(icon))
  tray.setToolTip('Reel Studio')
  tray.on('click', openWindow)
  const refresh = () => void update(openWindow)
  publisherHost.onEvent((e) => {
    if (e.type === 'overview' || e.type === 'scheduler' || e.type === 'job') {
      if (refreshTimer) return
      refreshTimer = setTimeout(() => {
        refreshTimer = null
        refresh()
      }, 1000)
    }
  })
  refresh()
}

function refreshSoon(openWindow: () => void): void {
  setTimeout(() => void update(openWindow), 500)
}

async function update(openWindow: () => void): Promise<void> {
  if (!tray) return
  const r = await publisherHost.call('overview', {})
  if (!tray) return // destroyed while it was asked (quitting)
  const o = r.ok ? (r.value as Overview) : null
  const next = o?.next[0]
  const failing = (o?.counts.FAILED ?? 0) + (o?.instagramCounts.FAILED ?? 0)
  const status = [
    next
      ? `Next: ${next.label ?? next.filename} (${next.platform}) at ${new Date(next.at).toLocaleString()}`
      : 'No posts scheduled',
    o
      ? `Uploads today ${o.quotas.uploads.used}/${o.quotas.uploads.limit} · Instagram ${o.quotas.instagram.used}/${o.quotas.instagram.limit}`
      : '',
    failing ? `${failing} failed` : '',
    o?.paused.facebook ? 'Facebook paused' : '',
    o?.paused.instagram ? 'Instagram paused' : '',
  ].filter(Boolean)
  tray.setToolTip(`Reel Studio\n${status.join('\n')}`)
  const paused = o?.scheduler.paused ?? false
  tray.setContextMenu(
    Menu.buildFromTemplate([
      ...status.map((label) => ({ label, enabled: false })),
      { type: 'separator' as const },
      { label: 'Open Reel Studio', click: openWindow },
      { label: 'Open calendar', click: () => openAt({ screen: 'calendar' }) },
      ...(failing
        ? [
            {
              label: `Retry failed (${failing})`,
              // Failed posts go back in line; ones whose time passed wait for the catch-up decision.
              click: () =>
                void Promise.all([
                  publisherHost.call('retry', {}),
                  publisherHost.call('instagramRetry', {}),
                ]).then(() => refreshSoon(openWindow)),
            },
          ]
        : []),
      {
        label: paused ? 'Resume background publishing' : 'Pause background publishing',
        click: () => void publisherHost.call('setScheduler', { paused: !paused }),
      },
      { type: 'separator' as const },
      { label: 'Quit', click: () => app.quit() },
    ]),
  )
}

export function destroyTray(): void {
  tray?.destroy()
  tray = null
}

export function hasWindow(): boolean {
  return BrowserWindow.getAllWindows().length > 0
}
