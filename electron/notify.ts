import { BrowserWindow, Notification } from 'electron'
import type { QueueState } from '@shared/export'
import { showWindow } from './openTarget'

const shown = new Set<Notification>()

/** A desktop notification when an export batch ends — unless the window is focused (the drawer shows it). */
export function notifyExportDone(state: QueueState): void {
  if (!Notification.isSupported()) return
  if (BrowserWindow.getAllWindows().some((w) => w.isFocused())) return
  const done = state.jobs.filter((j) => j.status === 'done').length
  const failed = state.jobs.filter((j) => j.status === 'error').length
  const cancelled = state.jobs.filter((j) => j.status === 'cancelled').length
  const body =
    failed > 0
      ? `${done} of ${state.jobs.length} parts exported, ${failed} failed.`
      : cancelled > 0
        ? `${done} of ${state.jobs.length} parts exported (the rest were cancelled).`
        : `All ${done} parts exported.`
  const n = new Notification({ title: failed ? 'Export finished with errors' : 'Export finished', body })
  // Kept until closed (a collected notification loses its click); the click opens the window again.
  shown.add(n)
  n.on('click', () => {
    shown.delete(n)
    showWindow()
  })
  n.on('close', () => shown.delete(n))
  n.show()
  setTimeout(() => shown.delete(n), 86_400_000).unref()
}
