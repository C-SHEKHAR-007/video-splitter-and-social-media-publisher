import { RotateCcw, Trash2 } from 'lucide-react'
import { Button } from '../ui/Button'
import { retryOne, settleDeleted } from './retry'

/** A post Meta no longer has: say it was deleted (settled for good), or send it again. Both ask first. */
export function LostActions(props: { id: number; platform: 'facebook' | 'instagram' }) {
  return (
    <span className="flex shrink-0 items-center gap-1">
      <Button
        icon={<Trash2 size={13} />}
        data-testid="lost-deleted"
        title="It won’t be checked or sent again"
        onClick={() => void settleDeleted(props.platform, [props.id])}
      >
        It was deleted
      </Button>
      <Button
        icon={<RotateCcw size={13} />}
        data-testid="lost-resend"
        title="Check first that it isn’t live: it would be posted twice"
        onClick={() => void retryOne(props.platform, { id: props.id, lost: true })}
      >
        Send again…
      </Button>
    </span>
  )
}
