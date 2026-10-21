import { useEffect, useState } from 'react'
import type { PublishingResults } from '@shared/publishing'
import { errorText, pub } from '@/store/publishStore'
import { useUiStore } from '@/store/uiStore'
import { Button } from '../ui/Button'
import { Segmented } from '../ui/controls'
import { Modal } from './Modal'
import { ErrorNote, Spinner } from './ui'
import { when } from './format'

type Choice = 'reschedule' | 'post-spaced' | 'skip'

/**
 * The catch-up rule: posts that missed their time are never posted in a burst. Instagram: they came due
 * while the app was off. Facebook: they were never sent to Facebook. You choose: move them to free slots
 * (suggested), post them spaced out, or skip them.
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
  const name = platform === 'facebook' ? 'Facebook' : 'Instagram'
  const [choice, setChoice] = useState<Choice>('reschedule')
  const [preview, setPreview] = useState<PublishingResults['catchUp'] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const notify = useUiStore((s) => s.notify)

  const key = ids.join(',')
  useEffect(() => {
    pub('catchUp', { action: choice, ids: key.split(',').map(Number), apply: false, platform })
      .then(setPreview)
      .catch((err: unknown) => setError(errorText(err)))
  }, [choice, key, platform])

  const apply = async () => {
    try {
      await pub('catchUp', { action: choice, ids, apply: true, platform })
      notify(choice === 'skip' ? 'Skipped' : 'New times saved')
      onClose()
    } catch (err) {
      setError(errorText(err))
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
            disabled={!preview}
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
          { value: 'reschedule', label: 'Reschedule to free slots' },
          { value: 'post-spaced', label: 'Post now, spaced' },
          { value: 'skip', label: 'Skip' },
        ]}
      />
      <div className="mt-3">
        {error && <ErrorNote>{error}</ErrorNote>}
        {!preview && !error && <Spinner />}
        {preview && (
          <ul className="space-y-1" data-testid="catch-up-preview">
            {preview.changes.map((c) => (
              <li key={c.videoId} className="flex justify-between">
                <span>#{c.videoId}</span>
                <span className="text-muted">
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
