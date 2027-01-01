import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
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
import { usePublishStore } from '@/store/publishStore'
import { newProject, openProject, saveProject } from '@/services/project/projectActions'
import { useDocumentStore, useIsDirty } from '@/store/documentStore'
import { redo, undo, useEditorHistory, useEditorStore } from '@/store/editorStore'
import { useUiStore } from '@/store/uiStore'
import { useWorkspaceStore } from '@/store/workspaceStore'
import type { WorkspaceProject } from '@shared/workspace'
import { ExportStatus } from '../Export/ExportStatus'
import { JobsMenu, ModeTabs, StatusStrip } from '../Publish/Shell'
import { TemplatePicker } from '../Templates/TemplatePicker'
import { AboutDialog } from '../Brand/About'
import { BrandIcon } from '../Brand/Logo'
import { Button } from '../ui/Button'
import { Portal } from '../ui/Portal'
import { ThemeMenu } from './ThemeMenu'

/** An icon button whose label shows only on wide windows; the label is always its accessible name. */
function HeaderButton({
  label,
  icon,
  wide = false,
  className = '',
  ...rest
}: { label: string; icon: ReactNode; wide?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  // `wide` labels wait for a wider window (1600 px): the header has room for only some of them at 1440.
  return (
    <Button variant="ghost" aria-label={label} icon={icon} className={`px-2 ${className}`} {...rest}>
      <span className={wide ? 'hidden min-[1600px]:inline' : 'hidden min-[1440px]:inline'}>{label}</span>
    </Button>
  )
}

/**
 * The one header, for both modes: brand, Studio | Publish, the mode's own actions, then status, jobs
 * and (in Studio) Export. Fits a 1280 px window; labels appear when there is room.
 */
export function TopBar() {
  const mode = usePublishStore((s) => s.mode)
  const name = useEditorStore((s) => s.project.name)
  const hasSource = useEditorStore((s) => s.project.source !== null)
  const dirty = useIsDirty()
  const setExportOpen = useUiStore((s) => s.setExportOpen)
  const templatesOpen = useUiStore((s) => s.templatesOpen)
  const setTemplatesOpen = useUiStore((s) => s.setTemplatesOpen)
  const [aboutOpen, setAboutOpen] = useState(false)

  useEffect(() => {
    document.title = `${dirty ? '• ' : ''}${name} — Reel Studio`
  }, [dirty, name])

  return (
    <header
      data-testid="app-header"
      className="app-titlebar relative z-30 flex h-12 min-w-0 items-center gap-2 border-b border-line/70 bg-app/70 px-3 backdrop-blur-xl"
    >
      <button
        type="button"
        data-testid="brand"
        title="About Reel Studio"
        className="flex shrink-0 items-center gap-2 whitespace-nowrap rounded-md pr-1 hover:opacity-90"
        onClick={() => setAboutOpen(true)}
      >
        <span className="inline-flex rounded-lg shadow-[0_0_18px_rgba(139,92,246,0.45)]">
          <BrandIcon size={24} />
        </span>
        <span className="text-[14px] font-bold tracking-tight">Reel Studio</span>
      </button>
      <ModeTabs />
      {mode === 'studio' ? (
        <>
          <span className="mx-1 h-5 w-px shrink-0 bg-line" />
          <StudioActions />
        </>
      ) : (
        <span className="min-w-0 flex-1" />
      )}
      <div className="flex shrink-0 items-center gap-1.5">
        {mode === 'studio' && <ExportStatus />}
        <StatusStrip compact={mode === 'studio'} />
        <ThemeMenu />
        <JobsMenu />
        {mode === 'studio' && (
          <>
            <Button
              variant="ghost"
              aria-label="Keyboard shortcuts"
              title="Keyboard shortcuts (?)"
              icon={<Keyboard size={15} />}
              className="px-2"
              onClick={() => useUiStore.getState().setShortcutsOpen(true)}
            />
            <Button
              variant="primary"
              data-testid="open-export"
              icon={<Download size={15} />}
              disabled={!hasSource}
              title="Export parts (Ctrl+E)"
              className="ml-1"
              onClick={() => setExportOpen(true)}
            >
              Export
            </Button>
          </>
        )}
      </div>
      {/* In <body>: the frosted header would otherwise contain them. */}
      <Portal>
        {templatesOpen && <TemplatePicker onClose={() => setTemplatesOpen(false)} />}
        {aboutOpen && <AboutDialog onClose={() => setAboutOpen(false)} />}
      </Portal>
    </header>
  )
}

/** Studio's part of the header: the project name, file actions, undo and redo. */
function StudioActions() {
  const name = useEditorStore((s) => s.project.name)
  const setProjectName = useEditorStore((s) => s.setProjectName)
  const filePath = useDocumentStore((s) => s.filePath)
  const projectDir = useDocumentStore((s) => s.projectDir)
  const setHistoryOpen = useWorkspaceStore((s) => s.setHistoryOpen)
  const dirty = useIsDirty()
  const saveError = useDocumentStore((s) => s.saveError)
  const canUndo = useEditorHistory((h) => h.pastStates.length > 0)
  const canRedo = useEditorHistory((h) => h.futureStates.length > 0)
  const setTemplatesOpen = useUiStore((s) => s.setTemplatesOpen)

  return (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <div
        className="flex min-w-[96px] max-w-60 flex-1 items-center"
        title={projectDir ?? filePath ?? 'Not saved yet'}
      >
        <input
          aria-label="Project name"
          data-testid="project-name"
          value={name}
          onChange={(e) => setProjectName(e.target.value)}
          className="h-8 w-full min-w-0 truncate rounded-md border border-transparent bg-transparent px-2 font-medium hover:border-line focus:border-faint focus:bg-app focus:outline-none"
        />
        <span
          className={`ml-1 h-2 w-2 shrink-0 rounded-full ${saveError ? 'bg-danger' : dirty ? 'bg-muted' : 'bg-transparent'}`}
          title={saveError ? `Not saved: ${saveError}` : dirty ? 'Unsaved changes' : undefined}
          data-testid={saveError ? 'save-failed-dot' : dirty ? 'dirty-dot' : undefined}
        />
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        <HeaderButton
          label="New"
          icon={<FilePlus2 size={15} />}
          onClick={() => void newProject()}
          title="New project (Ctrl+N)"
        />
        <OpenMenu />
        <HeaderButton
          label="Save"
          icon={<Save size={15} />}
          onClick={(e) => void saveProject({ saveAs: e.shiftKey })}
          title="Save into the workspace (Ctrl+S; also saved automatically) · Shift-click: save a copy elsewhere"
          data-testid="save-button"
        />
        <HeaderButton
          wide
          label="History"
          icon={<History size={15} />}
          disabled={!projectDir}
          onClick={() => setHistoryOpen(true)}
          title="Exports and activity of this project; retry or resume unfinished exports"
          data-testid="history-button"
        />
        <HeaderButton
          wide
          label="Templates"
          icon={<LayoutTemplate size={15} />}
          onClick={() => setTemplatesOpen(true)}
          title="Templates: apply a design or save yours"
          data-testid="templates-button"
        />
        <span className="mx-1 h-5 w-px bg-line" />
        <Button
          variant="ghost"
          aria-label="Undo"
          title="Undo (Ctrl+Z)"
          icon={<Undo2 size={15} />}
          className="px-2"
          disabled={!canUndo}
          onClick={undo}
        />
        <Button
          variant="ghost"
          aria-label="Redo"
          title="Redo (Ctrl+Shift+Z)"
          icon={<Redo2 size={15} />}
          className="px-2"
          disabled={!canRedo}
          onClick={redo}
        />
      </div>
    </div>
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
      <HeaderButton
        label="Open"
        icon={<FolderOpen size={15} />}
        onClick={() => void openProject()}
        title="Open a project file (Ctrl+O)"
        data-testid="open-button"
        className="rounded-r-none"
      />
      <Button
        variant="ghost"
        aria-label="Recent projects"
        title="Recent projects"
        data-testid="recent-button"
        icon={<ChevronDown size={13} />}
        className="rounded-l-none px-1"
        onClick={() => setOpen((o) => !o)}
      />
      {open && (
        <div
          data-no-drag
          className="absolute left-0 top-9 z-30 w-96 animate-fade-up rounded-xl border border-line/80 bg-panel/95 p-1 shadow-2xl shadow-shade/50 backdrop-blur-xl"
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
                className="block w-full truncate rounded-lg px-2 py-1.5 text-left hover:bg-fg/[0.06]"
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
