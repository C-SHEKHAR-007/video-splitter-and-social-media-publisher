import { useEffect } from 'react'
import { player } from '@/services/player'
import { redo, undo, useEditorStore } from '@/store/editorStore'
import { beginTransaction, commitTransaction, inTransaction, setCloseOnNextBegin } from '@/store/transactions'
import { layersSelection, selectedLayerIds, useUiStore } from '@/store/uiStore'
import { copyLayers, hasClip, pasteLayers } from '@/services/layerClipboard'
import { jumpToSplit, splitAtPlayhead } from '@/components/Timeline/timelineActions'
import { newProject, openProject, saveProject } from '@/services/project/projectActions'
import { usePublishStore } from '@/store/publishStore'

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

function selectedLayerId(): string | null {
  const sel = useUiStore.getState().selection
  return sel.kind === 'layer' ? sel.id : null
}

/** Global editor shortcuts (PLAN §8). Ignored while typing in a field, where native editing applies. */
export function useKeyboardShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey
      const key = e.key.toLowerCase()
      // Ctrl+1 / 2 / 3: Home / Studio / Publish, from anywhere.
      const mode =
        mod && !e.shiftKey ? ({ '1': 'home', '2': 'studio', '3': 'publish' } as const)[key] : undefined
      if (mode) {
        e.preventDefault()
        if (mode !== 'studio') useUiStore.getState().setExportOpen(false)
        usePublishStore.getState().setMode(mode)
        return
      }
      // Everything else edits the project: only while Studio is shown (it stays mounted, hidden, in Publish).
      if (usePublishStore.getState().mode !== 'studio') return
      // File shortcuts work even while typing in a field.
      if (mod && key === 's') {
        e.preventDefault()
        void saveProject({ saveAs: e.shiftKey })
        return
      }
      if (mod && key === 'o') {
        e.preventDefault()
        void openProject()
        return
      }
      if (mod && key === 'n') {
        e.preventDefault()
        void newProject()
        return
      }
      if (isTyping(e.target)) return
      // A window is open over Studio (export drawer, templates, test frame, history, a question): editing
      // keys belong to it, not to the project behind it (Delete would remove a layer, S add a split).
      if (document.querySelector('[aria-modal="true"]')) return
      const editor = useEditorStore.getState()
      const layerId = selectedLayerId()
      const many = selectedLayerIds(useUiStore.getState().selection)

      if (mod && (key === 'z' || key === 'y')) flushNudge()
      if (mod && key === 'z') {
        if (e.shiftKey) redo()
        else undo()
      } else if (mod && key === 'e') {
        if (editor.project.source) useUiStore.getState().setExportOpen(true)
      } else if (mod && key === 'y') {
        redo()
      } else if (mod && key === 'd' && many.length > 1) {
        useUiStore.getState().select(layersSelection(editor.duplicateLayers(many)))
      } else if (mod && key === 'd' && layerId) {
        const id = editor.duplicateLayer(layerId)
        if (id) useUiStore.getState().select({ kind: 'layer', id })
      } else if (mod && key === 'a' && !e.shiftKey) {
        // Every visible layer (locked ones too: they can be copied, just not moved).
        useUiStore
          .getState()
          .select(layersSelection(editor.project.layers.filter((l) => l.visible).map((l) => l.id)))
      } else if (mod && (key === 'c' || key === 'x') && many.length) {
        const n = copyLayers(many)
        if (key === 'x') {
          editor.removeLayers(many)
          useUiStore.getState().select({ kind: 'none' })
        }
        useUiStore.getState().notify(`${key === 'x' ? 'Cut' : 'Copied'} ${n} layer${n === 1 ? '' : 's'}`)
      } else if (mod && key === 'v' && hasClip()) {
        useUiStore.getState().select(layersSelection(pasteLayers()))
      } else if (mod || e.altKey) {
        return
      } else if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        useUiStore.getState().selection.kind === 'split'
      ) {
        const sel = useUiStore.getState().selection
        if (sel.kind === 'split') editor.removeSplit(sel.frame)
        useUiStore.getState().select({ kind: 'none' })
      } else if (e.key === '?') {
        useUiStore.getState().setShortcutsOpen(true)
      } else if (key === 's') {
        splitAtPlayhead()
      } else if (e.key === '[') {
        jumpToSplit(-1)
      } else if (e.key === ']') {
        jumpToSplit(1)
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && many.length) {
        editor.removeLayers(many)
        useUiStore.getState().select({ kind: 'none' })
      } else if (e.key === 'Escape') {
        useUiStore.getState().select({ kind: 'none' })
      } else if (
        e.key.startsWith('Arrow') &&
        useUiStore.getState().selection.kind === 'video' &&
        editor.project.source
      ) {
        // With the video selected, arrows move it (Shift = 10 px).
        const d = e.shiftKey ? 10 : 1
        const vf = editor.project.videoFrame
        const dx = e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0
        const dy = e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0
        nudgeStep()
        editor.setVideoFrame({ x: vf.x + dx, y: vf.y + dy })
      } else if (e.key.startsWith('Arrow') && many.length > 1) {
        // Several layers: all move together (locked ones stay), one undo step per run.
        const d = e.shiftKey ? 10 : 1
        const dx = e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0
        const dy = e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0
        nudgeStep()
        editor.moveLayersBy(many, dx, dy)
      } else if (e.key.startsWith('Arrow') && layerId) {
        // With a layer selected, arrows nudge it (Shift = 10 px) instead of stepping frames.
        const layer = editor.project.layers.find((l) => l.id === layerId)
        if (!layer || layer.locked) return
        const d = e.shiftKey ? 10 : 1
        const dx = e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0
        const dy = e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0
        nudgeStep()
        editor.updateLayer(layerId, { x: layer.x + dx, y: layer.y + dy })
      } else if (e.key === ' ') {
        player.togglePlay()
      } else if (key === 'k' && !e.shiftKey) {
        player.pause()
      } else if (key === 'l' && !e.shiftKey) {
        player.playForward()
      } else if (key === 'j' && !e.shiftKey) {
        player.skipSeconds(-5)
      } else if (e.key === 'ArrowLeft') {
        if (e.shiftKey) player.stepSeconds(-1)
        else player.step(-1)
      } else if (e.key === 'ArrowRight') {
        if (e.shiftKey) player.stepSeconds(1)
        else player.step(1)
      } else if (e.key === 'Home') {
        player.pause()
        player.seekFrame(0)
      } else if (e.key === 'End') {
        player.pause()
        player.seekFrame(player.lastFrame)
      } else {
        return
      }
      e.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
}

let nudging: ReturnType<typeof setTimeout> | null = null

/** A run of arrow presses is one undo step: it closes 600 ms after the last press. */
function nudgeStep(): void {
  if (nudging) clearTimeout(nudging)
  else if (inTransaction())
    return // part of another edit already open (a drag)
  else {
    beginTransaction()
    // Anything else that starts an edit (a drag, a field) ends the run first, so each stays its own step.
    setCloseOnNextBegin(flushNudge)
  }
  nudging = setTimeout(flushNudge, 600)
}

/** Closes a nudge run now (before undo / redo, or another edit). Only ever its own group. */
function flushNudge(): void {
  if (!nudging) return
  clearTimeout(nudging)
  nudging = null
  setCloseOnNextBegin(null)
  commitTransaction()
}
