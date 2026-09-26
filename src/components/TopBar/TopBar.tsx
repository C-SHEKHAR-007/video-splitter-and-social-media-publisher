import { Download, FilePlus2, FolderOpen, LayoutTemplate, Redo2, Save, Undo2 } from 'lucide-react'
import { platform } from '@/platform'
import { redo, undo, useEditorHistory, useEditorStore } from '@/store/editorStore'
import { useUiStore } from '@/store/uiStore'
import { ExportStatus } from '../Export/ExportStatus'
import { Button } from '../ui/Button'

export function TopBar() {
  const name = useEditorStore((s) => s.project.name)
  const setProjectName = useEditorStore((s) => s.setProjectName)
  const newProject = useEditorStore((s) => s.newProject)
  const { versions } = platform.appInfo
  const canUndo = useEditorHistory((h) => h.pastStates.length > 0)
  const canRedo = useEditorHistory((h) => h.futureStates.length > 0)
  const select = useUiStore((s) => s.select)
  const setExportOpen = useUiStore((s) => s.setExportOpen)
  const hasSource = useEditorStore((s) => s.project.source !== null)

  return (
    <header className="flex items-center gap-3 border-b border-line bg-panel px-3">
      <div className="flex items-center gap-2 pr-2">
        <div className="h-5 w-3 rounded-sm bg-accent" aria-hidden />
        <span className="font-semibold tracking-tight">Reel Studio</span>
      </div>
      <input
        aria-label="Project name"
        value={name}
        onChange={(e) => setProjectName(e.target.value)}
        className="h-8 w-56 rounded-md border border-transparent bg-transparent px-2 hover:border-line focus:border-faint focus:bg-app focus:outline-none"
      />
      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          icon={<FilePlus2 size={15} />}
          onClick={() => {
            newProject()
            select({ kind: 'none' })
          }}
        >
          New
        </Button>
        <Button variant="ghost" icon={<FolderOpen size={15} />} disabled title="Coming in Phase 7">
          Open
        </Button>
        <Button variant="ghost" icon={<Save size={15} />} disabled title="Coming in Phase 7">
          Save
        </Button>
        <Button variant="ghost" icon={<LayoutTemplate size={15} />} disabled title="Coming in Phase 7">
          Templates
        </Button>
        <span className="mx-1 h-5 w-px bg-line" />
        <Button
          variant="ghost"
          aria-label="Undo"
          title="Undo (Ctrl+Z)"
          icon={<Undo2 size={15} />}
          disabled={!canUndo}
          onClick={undo}
        />
        <Button
          variant="ghost"
          aria-label="Redo"
          title="Redo (Ctrl+Shift+Z)"
          icon={<Redo2 size={15} />}
          disabled={!canRedo}
          onClick={redo}
        />
      </div>
      <div className="ml-auto flex items-center gap-3">
        <ExportStatus />
        <span className="font-mono text-[11px] text-faint" title="Electron / Chromium / Node">
          {versions.electron
            ? `e${versions.electron} · c${versions.chrome.split('.')[0]} · n${versions.node}`
            : 'browser preview'}
        </span>
        <Button
          variant="primary"
          data-testid="open-export"
          icon={<Download size={15} />}
          disabled={!hasSource}
          title="Export parts (Ctrl+E)"
          onClick={() => setExportOpen(true)}
        >
          Export
        </Button>
      </div>
    </header>
  )
}
