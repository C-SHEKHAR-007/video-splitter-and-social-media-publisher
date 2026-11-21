import type { PublishAction, VideoPatch } from '@shared/publishing'
import { act, pub } from '@/store/publishStore'
import { useUiStore } from '@/store/uiStore'

/*
 * Undo for plan changes (clear times, skip, move, shift, schedule): the Facebook and Instagram plan of
 * each video is noted before the change, and "Undo" in the message puts it back. Posts sent meanwhile
 * aren't touched (the publisher refuses those, as for any edit).
 */

interface Plan {
  action: PublishAction | null
  scheduledAt: string | null
}

export interface PlanSnapshot {
  id: number
  facebook: Plan
  instagram: Plan | null
}

export type Platforms = { facebook?: boolean; instagram?: boolean }

/** The current plans of these videos. */
export async function snapshotPlans(ids: readonly number[]): Promise<PlanSnapshot[]> {
  const out: PlanSnapshot[] = []
  for (let i = 0; i < ids.length; i += 500) {
    const page = await pub('listVideos', { filter: { ids: ids.slice(i, i + 500) }, limit: 500 })
    for (const v of page.items)
      out.push({
        id: v.id,
        facebook: { action: v.action, scheduledAt: v.scheduledAt },
        instagram: v.instagram ? { action: v.instagram.action, scheduledAt: v.instagram.scheduledAt } : null,
      })
  }
  return out
}

/** Puts the noted plans back (only the platforms the change touched). */
export async function restorePlans(snapshot: readonly PlanSnapshot[], which: Platforms): Promise<number> {
  let restored = 0
  for (const s of snapshot) {
    const patch: VideoPatch = {}
    if (which.facebook)
      Object.assign(patch, { action: s.facebook.action, scheduledAt: s.facebook.scheduledAt })
    if (which.instagram)
      patch.instagram = s.instagram
        ? { action: s.instagram.action, scheduledAt: s.instagram.scheduledAt }
        : { action: null, scheduledAt: null }
    const r = await pub('bulkUpdate', { ids: [s.id], patch })
    restored += r.updated
  }
  return restored
}

/** The message after a plan change, with "Undo" that puts the noted plans back. */
export function notifyUndo(text: string, snapshot: readonly PlanSnapshot[], which: Platforms): void {
  useUiStore.getState().notify(text, 'info', {
    label: 'Undo',
    run: () =>
      void act(restorePlans(snapshot, which), (n) =>
        n ? `Put back the plan of ${n} video(s)` : 'Nothing to put back',
      ),
  })
}
