import { powerSaveBlocker } from 'electron'

// Long exports and preview copies must not be interrupted by the system sleeping.
// One blocker is held while any reason is active.
const reasons = new Set<string>()
let blockerId: number | null = null

function update(): void {
  if (reasons.size > 0 && blockerId === null) {
    blockerId = powerSaveBlocker.start('prevent-app-suspension')
    console.log(`[reel] sleep blocked (${[...reasons].join(', ')})`)
  }
  if (reasons.size === 0 && blockerId !== null) {
    powerSaveBlocker.stop(blockerId)
    blockerId = null
    console.log('[reel] sleep allowed')
  }
}

export function setBusy(reason: string, active: boolean): void {
  if (active) reasons.add(reason)
  else reasons.delete(reason)
  update()
}

export async function busy<T>(reason: string, task: () => Promise<T>): Promise<T> {
  setBusy(reason, true)
  try {
    return await task()
  } finally {
    setBusy(reason, false)
  }
}

export function isPreventingSleep(): boolean {
  return blockerId !== null && powerSaveBlocker.isStarted(blockerId)
}
