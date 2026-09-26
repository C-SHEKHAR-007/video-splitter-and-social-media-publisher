import { beforeEach, describe, expect, it } from 'vitest'
import { useEditorStore } from '@/store/editorStore'

describe('editorStore history', () => {
  beforeEach(() => {
    useEditorStore.getState().newProject()
    useEditorStore.temporal.getState().clear()
  })

  it('undoes and redoes project changes', () => {
    const { setProjectName } = useEditorStore.getState()
    setProjectName('A')
    setProjectName('B')
    expect(useEditorStore.getState().project.name).toBe('B')

    useEditorStore.temporal.getState().undo()
    expect(useEditorStore.getState().project.name).toBe('A')

    useEditorStore.temporal.getState().redo()
    expect(useEditorStore.getState().project.name).toBe('B')
  })
})
