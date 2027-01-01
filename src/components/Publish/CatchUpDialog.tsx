import { useEffect, useState } from 'react'
import type { PublishingResults } from '@shared/publishing'
import { errorText, pub, usePublishStore } from '@/store/publishStore'
import { Button } from '../ui/Button'
import { Segmented } from '../ui/controls'
import { Modal } from './Modal'
import { ErrorNote, Spinner } from './ui'
import { when } from './format'
import { notifyUndo, snapshotPlans } from './undo'

type Choice = 'reschedule' | 'push-back' | 'post-spaced' | 'skip'

/** Facebook posts have to be uploaded ahead of their time. */
const FACEBOOK_SPACED =
  'Plans them from 30 minutes from now, one at a time with at least 15 minutes between them.'

const EXPLAIN: Record<Choice, string> = {
  reschedule:
    'Each missed post takes the next free posting slot. Later posts keep their times, so episodes can go out of order.',
  'push-back':
    'Keeps the order: the missed posts take their places again and everything planned after them moves the same number of days later.',
  'post-spaced': 'Posts them from 10 minutes from now, one at a time with at least 15 minutes between them.',
  skip: 'They won’t be posted. You can plan them again later from the Queue.',
}

/**
 * The catch-up rule: posts that missed their time are never posted in a burst. Instagram: they came due
 * while the app was off. Facebook: they were never sent to Facebook. You choose: move them to free slots
 * (suggested), push them and everything after them back by whole days, post them spaced out, or skip
 * them. Undo puts the plans back.
 */
export function CatchUpDialog({
  ids,
  onClose,
  platform = 'instagram',
}: {
  ids: number[]
  onClose: () => void
  platform?: 'facebook' | 'instagram'
}) {
  const autopilot = usePublishStore((s) => s.scheduler?.autopilot ?? false)
  const name = platform === 'facebook' ? 'Facebook' : 'Instagram'
  const [choice, setChoice] = useState<Choice>('reschedule')
  const [preview, setPreview] = useState<PublishingResults['catchUp'] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const key = ids.join(',')
  useEffect(() => {
    pub('catchUp', { action: choice, ids: key.split(',').map(Number), apply: false, platform })
      .then((p) => {
        setPreview(p)
        setError(null)
      })
      .catch((err: unknown) => setError(errorText(err)))
  }, [choice, key, platform])

  const [busy, setBusy] = useState(false)
  const apply = async () => {
    // One at a time: a second click would note the already-changed plans as the ones to undo to.
    if (busy) return
    setBusy(true)
    try {
      const touched = preview ? preview.changes.map((c) => c.videoId) : ids
      const before = await snapshotPlans(touched)
      const r = await pub('catchUp', { action: choice, ids, apply: true, platform })
      const text =
        choice === 'skip'
          ? 'Skipped'
          : r.pushBack
            ? `Moved ${r.changes.length} post(s) ${r.pushBack.days} day(s) later`
            : 'New times saved'
      notifyUndo(text, before, platform === 'facebook' ? { facebook: true } : { instagram: true })
      onClose()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title={`${ids.length} ${name} post(s) missed their time`}
      onClose={onClose}
      testId="catch-up-dialog"
      footer={
        <>
          <Button className="ml-auto" onClick={onClose}>
            Later
          </Button>
          <Button
            variant="primary"
            data-testid="catch-up-apply"
            onClick={() => void apply()}
            disabled={!preview || busy}
          >
            {choice === 'skip' ? 'Skip them' : 'Save the new times'}
          </Button>
        </>
      }
    >
      <p className="mb-3 text-muted">
        {platform === 'facebook'
          ? 'Their time passed before they were sent to Facebook, so they did not go out. Posting them all at once looks like spam, so nothing is posted until you choose.'
          : 'They came due while Reel Studio was closed. Posting them all at once looks like spam to Instagram, so nothing is posted until you choose.'}
      </p>
      <Segmented
        value={choice}
        onChange={(c) => {
          setPreview(null)
          setChoice(c)
        }}
        options={[
          { value: 'reschedule', label: 'Free slots' },
          { value: 'push-back', label: 'Push the rest back' },
          { value: 'post-spaced', label: 'Post now, spaced' },
          { value: 'skip', label: 'Skip' },
        ]}
      />
      <p className="mt-2 text-[12px] text-muted" data-testid="catch-up-explain">
        {platform === 'facebook' && choice === 'post-spaced' ? FACEBOOK_SPACED : EXPLAIN[choice]}
        {platform === 'facebook' && choice !== 'skip' && !autopilot && (
          <span className="text-warn">
            {' '}
            Autopilot is off: then press Send to Facebook, or they stay in Reel Studio and miss their time
            again.
          </span>
        )}
      </p>
      <div className="mt-3">
        {error && <ErrorNote>{error}</ErrorNote>}
        {!preview && !error && <Spinner />}
        {preview?.pushBack && (
          <p className="mb-2 text-[12px]" data-testid="catch-up-summary">
            {preview.changes.length - preview.pushBack.later} missed and {preview.pushBack.later} later
            post(s) move {preview.pushBack.days} day(s) later.
            {preview.pushBack.kept > 0 && (
              <span className="text-warn">
                {' '}
                {preview.pushBack.kept} already sent to Facebook keep their times.
              </span>
            )}
          </p>
        )}
        {preview && (
          <ul className="max-h-64 space-y-1 overflow-y-auto pr-1" data-testid="catch-up-preview">
            {preview.changes.map((c) => (
              <li key={c.videoId} className="flex justify-between gap-3">
                <span className="min-w-0 truncate">{c.label ?? `#${c.videoId}`}</span>
                <span className="shrink-0 text-muted">
                  {c.from && c.at ? `${when(c.from)} → ` : ''}
                  {c.at ? when(c.at) : choice === 'skip' ? 'skipped' : 'no free slot: left as it is'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  )
}
