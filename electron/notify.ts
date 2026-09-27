import { BrowserWindow, Notification } from 'electron'
import type { QueueState } from '@shared/export'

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
  n.on('click', () => BrowserWindow.getAllWindows()[0]?.show())
  n.show()
}
