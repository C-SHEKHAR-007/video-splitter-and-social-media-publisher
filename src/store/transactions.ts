import type { Project } from '@/models/project'
import { setBeforeHistoryStep, useEditorStore } from './editorStore'

let before: Project | null = null
let closeOnNextBegin: (() => void) | null = null

// Undo / Redo close an open edit first (whichever button or key they come from): a run of nudges ends; a
// field that still has focus (a colour, its opacity) records its change, then goes on in a new group.
setBeforeHistoryStep(() => {
  if (closeOnNextBegin) {
    const close = closeOnNextBegin
    closeOnNextBegin = null
    close()
    return
  }
  if (!before) return
  commitTransaction()
  return beginTransaction
})

/** Registers how to close the open group when another edit begins (null: nothing to close). */
export function setCloseOnNextBegin(close: (() => void) | null): void {
  closeOnNextBegin = close
}

/**
 * Groups a continuous edit (drag, slider scrub, typing in a field) into ONE undo step (PLAN §11, fix P4).
 * History is paused while live updates flow; commit pushes the pre-edit snapshot as a single entry.
 */
export function beginTransaction(): void {
  // A group that should end when anything else starts (a run of arrow nudges) closes first.
  if (closeOnNextBegin) {
    const close = closeOnNextBegin
    closeOnNextBegin = null
    close()
  }
  if (before) return
  before = useEditorStore.getState().project
  useEditorStore.temporal.getState().pause()
}

export function commitTransaction(): void {
  if (!before) return
  const snapshot = before
  before = null
  const temporal = useEditorStore.temporal
  temporal.getState().resume()
  if (useEditorStore.getState().project === snapshot) return // nothing changed
  const { pastStates } = temporal.getState()
  const trimmed = [...pastStates, { project: snapshot }].slice(-200)
  temporal.setState({ pastStates: trimmed, futureStates: [] })
}

/** Drops an open transaction without recording it (the project is being replaced: open/new/restore). */
export function discardTransaction(): void {
  if (!before) return
  before = null
  useEditorStore.temporal.getState().resume()
}

export function inTransaction(): boolean {
  return before !== null
}
