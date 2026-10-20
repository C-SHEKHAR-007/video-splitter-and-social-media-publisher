import { useEffect, useRef, useState } from 'react'
import {
  ChevronDown,
  Download,
  FilePlus2,
  FolderOpen,
  History,
  Keyboard,
  LayoutTemplate,
  Redo2,
  Save,
  Undo2,
} from 'lucide-react'
import { platform } from '@/platform'
import { newProject, openProject, saveProject } from '@/services/project/projectActions'
import { useDocumentStore, useIsDirty } from '@/store/documentStore'
import { redo, undo, useEditorHistory, useEditorStore } from '@/store/editorStore'
import { useUiStore } from '@/store/uiStore'
import { useWorkspaceStore } from '@/store/workspaceStore'
import type { WorkspaceProject } from '@shared/workspace'
import { ExportStatus } from '../Export/ExportStatus'
import { TemplatePicker } from '../Templates/TemplatePicker'
import { AboutDialog } from '../Brand/About'
import { BrandIcon } from '../Brand/Logo'
import { Button } from '../ui/Button'

export function TopBar() {
  const name = useEditorStore((s) => s.project.name)
  const setProjectName = useEditorStore((s) => s.setProjectName)
  const hasSource = useEditorStore((s) => s.project.source !== null)
  const filePath = useDocumentStore((s) => s.filePath)
  const projectDir = useDocumentStore((s) => s.projectDir)
  const setHistoryOpen = useWorkspaceStore((s) => s.setHistoryOpen)
  const dirty = useIsDirty()
  const canUndo = useEditorHistory((h) => h.pastStates.length > 0)
  const canRedo = useEditorHistory((h) => h.futureStates.length > 0)
  const setExportOpen = useUiStore((s) => s.setExportOpen)
  const templatesOpen = useUiStore((s) => s.templatesOpen)
  const setTemplatesOpen = useUiStore((s) => s.setTemplatesOpen)
  const { versions } = platform.appInfo
  const [aboutOpen, setAboutOpen] = useState(false)

  useEffect(() => {
    document.title = `${dirty ? '• ' : ''}${name} — Reel Studio`
  }, [dirty, name])

  return (
    <header className="flex items-center gap-3 border-b border-line bg-panel px-3">
      <button
        type="button"
        data-testid="brand"
        title="About Reel Studio"
        className="flex items-center gap-2 rounded-md pr-2 hover:opacity-90"
        onClick={() => setAboutOpen(true)}
      >
        <BrandIcon size={24} />
        <span className="font-semibold tracking-tight">Reel Studio</span>
      </button>
      <div className="flex items-center" title={projectDir ?? filePath ?? 'Not saved yet'}>
        <input
          aria-label="Project name"
          data-testid="project-name"
          value={name}
          onChange={(e) => setProjectName(e.target.value)}
          className="h-8 w-52 rounded-md border border-transparent bg-transparent px-2 hover:border-line focus:border-faint focus:bg-app focus:outline-none"
        />
        {dirty && (
          <span className="h-2 w-2 rounded-full bg-muted" title="Unsaved changes" data-testid="dirty-dot" />
        )}
      </div>
      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          icon={<FilePlus2 size={15} />}
          onClick={() => void newProject()}
          title="New project (Ctrl+N)"
        >
          New
        </Button>
        <OpenMenu />
        <Button
          variant="ghost"
          icon={<Save size={15} />}
          onClick={(e) => void saveProject({ saveAs: e.shiftKey })}
          title="Save into the workspace (Ctrl+S; also saved automatically) · Shift-click: save a copy elsewhere"
          data-testid="save-button"
        >
          Save
        </Button>
        <Button
          variant="ghost"
          icon={<History size={15} />}
          disabled={!projectDir}
          onClick={() => setHistoryOpen(true)}
          title="Exports and activity of this project; retry or resume unfinished exports"
          data-testid="history-button"
        >
          History
        </Button>
        <Button
          variant="ghost"
          icon={<LayoutTemplate size={15} />}
          onClick={() => setTemplatesOpen(true)}
          data-testid="templates-button"
        >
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
          aria-label="Keyboard shortcuts"
          title="Keyboard shortcuts (?)"
          icon={<Keyboard size={15} />}
          onClick={() => useUiStore.getState().setShortcutsOpen(true)}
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
      {templatesOpen && <TemplatePicker onClose={() => setTemplatesOpen(false)} />}
      {aboutOpen && <AboutDialog onClose={() => setAboutOpen(false)} />}
    </header>
  )
}

function OpenMenu() {
  const [open, setOpen] = useState(false)
  const [recent, setRecent] = useState<WorkspaceProject[]>([])
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    void platform.workspaceProjects().then((list) => setRecent(list.slice(0, 10)))
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [open])

  return (
    <div ref={ref} className="relative flex">
      <Button
        variant="ghost"
        icon={<FolderOpen size={15} />}
        onClick={() => void openProject()}
        title="Open project (Ctrl+O)"
        data-testid="open-button"
        className="rounded-r-none pr-2"
      >
        Open
      </Button>
      <Button
        variant="ghost"
        aria-label="Recent projects"
        data-testid="recent-button"
        icon={<ChevronDown size={13} />}
        className="rounded-l-none px-1"
        onClick={() => setOpen((o) => !o)}
      />
      {open && (
        <div
          className="absolute left-0 top-9 z-30 w-96 rounded-md border border-line bg-raised p-1 shadow-xl"
          data-testid="recent-menu"
        >
          <p className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-muted">
            Recent projects
          </p>
          {recent.length === 0 ? (
            <p className="px-2 py-1.5 text-faint">None yet</p>
          ) : (
            recent.map((p) => (
              <button
                key={p.dir}
                type="button"
                data-testid="recent-item"
                title={p.dir}
                className="block w-full truncate rounded px-2 py-1.5 text-left hover:bg-panel"
                onClick={() => {
                  setOpen(false)
                  void openProject(p.projectPath)
                }}
              >
                <span className="font-medium">{p.name}</span>
                <span className="ml-2 text-[11px] text-faint">{p.sourceName ?? ''}</span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  )
}
