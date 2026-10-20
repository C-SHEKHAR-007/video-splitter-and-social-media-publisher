import { gt, lt, max } from 'drizzle-orm'
import type { PublishingEvent, PublishingEventBody } from '@shared/publishing'
import type { Db } from '../core/db/client.js'
import { events } from '../core/db/schema.js'

const KEEP_DAYS = 7
const REPLAY_LIMIT = 1000

/**
 * The live event stream: every event gets an increasing id and is stored, so a window that reloads
 * (or opens after the app ran in the tray) asks for what it missed with `since(lastId)`.
 */
export class EventLog {
  private listeners = new Set<(e: PublishingEvent) => void>()

  constructor(
    private readonly db: Db,
    private readonly now: () => Date = () => new Date(),
  ) {}

  emit(body: PublishingEventBody): PublishingEvent {
    const at = this.now().toISOString()
    const row = this.db
      .insert(events)
      .values({ at, type: body.type, data: body })
      .returning({ id: events.id })
      .get()
    const event = { ...body, id: row.id, at } as PublishingEvent
    for (const fn of this.listeners) fn(event)
    return event
  }

  subscribe(fn: (e: PublishingEvent) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  since(afterId: number): PublishingEvent[] {
    return this.db
      .select()
      .from(events)
      .where(gt(events.id, afterId))
      .orderBy(events.id)
      .limit(REPLAY_LIMIT)
      .all()
      .map((r) => ({ ...(r.data as PublishingEventBody), id: r.id, at: r.at }) as PublishingEvent)
  }

  lastId(): number {
    return (
      this.db
        .select({ id: max(events.id) })
        .from(events)
        .get()?.id ?? 0
    )
  }

  /** Events older than a week are only history; the activity log keeps what matters. */
  prune(): number {
    const cutoff = new Date(this.now().getTime() - KEEP_DAYS * 86_400_000).toISOString()
    return this.db.delete(events).where(lt(events.at, cutoff)).run().changes
  }
}
