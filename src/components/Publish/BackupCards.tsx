import { useEffect, useState } from 'react'
import { DatabaseBackup, Download, FolderOpen, History, Upload } from 'lucide-react'
import type { BackupKind, RestoreView, SettingsImportView } from '@shared/publishing'
import { platform } from '@/platform'
import { errorText, pub, resyncPublishing, usePublishQuery, usePublishStore } from '@/store/publishStore'
import { useUiStore } from '@/store/uiStore'
import { Button } from '../ui/Button'
import { Modal } from './Modal'
import { Card, ErrorNote, Spinner } from './ui'
import { relative, when } from './format'

/*
 * Settings → Backups (list, restore, open the folder) and Move to a new computer (settings file).
 * PLAN rev 19.
 */

const KIND: Record<BackupKind, string> = {
  nightly: 'Nightly',
  manual: 'Made by you',
  'before-restore': 'Before a restore',
  'before-import': 'Before an import',
  other: 'Other',
}

const size = (bytes: number) =>
  bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`

type Source = { name: string } | { path: string }

export function BackupsCard() {
  const { data, error, reload } = usePublishQuery('listBackups', {}, { live: 'settings' })
  const notify = useUiStore((s) => s.notify)
  const [restore, setRestore] = useState<Source | null>(null)
  // A backup job finishing adds one to the list.
  const lastBackup = usePublishStore(
    (s) => s.jobs.find((j) => j.kind === 'backup' && j.status === 'succeeded')?.id ?? null,
  )
  useEffect(() => {
    if (lastBackup) reload()
    // reload is stable enough; only a newly finished backup should refresh
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastBackup])

  return (
    <Card title="Backups" testId="backups">
      <p className="mb-2 text-muted">
        Your publishing data (videos, captions, plans, templates and settings) is copied every night. The last
        seven are kept, plus the copies made before a restore or an import.
      </p>
      <div className="mb-3 flex flex-wrap gap-2">
        <Button
          icon={<DatabaseBackup size={14} />}
          data-testid="backup-now"
          onClick={() =>
            void pub('backupNow', {})
              .then(() => notify('Backing up…'))
              .catch((err: unknown) => notify(errorText(err), 'warn'))
          }
        >
          Back up now
        </Button>
        <Button
          icon={<History size={14} />}
          data-testid="restore-from-file"
          onClick={() =>
            void platform.publishing
              .pickBackupFile()
              .then((path) => path && setRestore({ path }))
              .catch((err: unknown) => notify(errorText(err), 'warn'))
          }
        >
          Restore from a file…
        </Button>
        <Button
          icon={<FolderOpen size={14} />}
          onClick={() =>
            void platform.publishing
              .openBackupsFolder()
              .catch((err: unknown) => notify(errorText(err), 'warn'))
          }
        >
          Open folder
        </Button>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Spinner />}
      {data?.length === 0 && <p className="text-[12px] text-faint">No backups yet.</p>}
      {data && data.length > 0 && (
        <ul className="max-h-72 divide-y divide-line/60 overflow-y-auto pr-1" data-testid="backup-list">
          {data.map((b) => (
            <li key={b.name} className="flex items-center gap-3 py-2" data-testid="backup-row">
              <div className="min-w-0 flex-1">
                <p className="truncate">
                  <span className="font-medium">{when(b.at)}</span>
                  <span className="text-faint"> · {relative(b.at)}</span>
                </p>
                <p className="truncate text-[12px] text-muted">
                  {KIND[b.kind]} · {size(b.size)}
                  {b.error ? (
                    <span className="text-warn"> · {b.error}</span>
                  ) : (
                    ` · ${b.videos} video(s), ${b.planned} planned, ${b.posted} posted`
                  )}
                </p>
              </div>
              <Button
                className="shrink-0"
                data-testid="backup-restore"
                disabled={Boolean(b.error)}
                onClick={() => setRestore({ name: b.name })}
              >
                Restore
              </Button>
            </li>
          ))}
        </ul>
      )}
      {restore && (
        <RestoreDialog
          source={restore}
          onClose={() => setRestore(null)}
          onDone={() => {
            setRestore(null)
            reload()
          }}
        />
      )}
    </Card>
  )
}

function RestoreDialog({
  source,
  onClose,
  onDone,
}: {
  source: Source
  onClose: () => void
  onDone: () => void
}) {
  const [preview, setPreview] = useState<RestoreView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  const notify = useUiStore((s) => s.notify)
  const key = JSON.stringify(source)
  useEffect(() => {
    pub('restoreBackup', { ...(JSON.parse(key) as Source), apply: false })
      .then(setPreview)
      .catch((err: unknown) => setError(errorText(err)))
  }, [key])

  const restore = async () => {
    setWorking(true)
    setError(null)
    try {
      const r = await pub('restoreBackup', { ...source, apply: true })
      resyncPublishing()
      notify(
        `Restored the backup${r.at ? ` from ${when(r.at)}` : ''}. To undo, restore “Before a restore” from the list.`,
      )
      onDone()
    } catch (err) {
      setError(errorText(err))
      setWorking(false)
    }
  }

  return (
    <Modal
      title="Restore a backup"
      onClose={working ? () => {} : onClose}
      testId="restore-dialog"
      footer={
        <>
          <Button className="ml-auto" onClick={onClose} disabled={working}>
            Cancel
          </Button>
          <Button
            variant="primary"
            data-testid="restore-apply"
            disabled={!preview || working}
            onClick={() => void restore()}
          >
            {working ? 'Restoring…' : 'Restore'}
          </Button>
        </>
      }
    >
      {error && <ErrorNote>{error}</ErrorNote>}
      {!preview && !error && <Spinner />}
      {preview && (
        <div className="grid gap-3 text-[13px]" data-testid="restore-preview">
          <p>
            <span className="font-medium">{preview.at ? when(preview.at) : preview.source}</span>
            <span className="text-muted"> · {KIND[preview.kind]}</span>
          </p>
          <p className="text-muted">
            The backup has {preview.videos} video(s) ({preview.planned} planned, {preview.posted} posted),{' '}
            {preview.templates} caption template(s) and {preview.hashtagSets} hashtag set(s). The library has{' '}
            {preview.currentVideos} video(s) now.
          </p>
          <p className="rounded-lg border border-line/70 bg-fg/[0.03] p-2.5">
            Kept as they are now: your Facebook, Instagram and storage connections, the activity history
            {preview.sentSince > 0 ? (
              <>
                , and{' '}
                <strong data-testid="restore-kept">{preview.sentSince} post(s) sent since this backup</strong>{' '}
                (they won’t be posted again)
              </>
            ) : null}
            .
          </p>
          {preview.leaving > 0 && (
            <p className="text-warn" data-testid="restore-leaving">
              {preview.leaving} video(s) added since this backup will leave the library. Their files stay on
              disk; add them again if you need them.
            </p>
          )}
          <p className="text-[12px] text-faint">
            A copy of what you have now is saved first (“Before a restore”), so this can be undone.
          </p>
        </div>
      )}
    </Modal>
  )
}

export function MoveSettingsCard({ labelOf }: { labelOf: (key: string) => string }) {
  const notify = useUiStore((s) => s.notify)
  const [content, setContent] = useState<string | null>(null)

  const exportFile = async () => {
    try {
      const r = await pub('exportSettings', {})
      const path = await platform.publishing.saveSettingsFile(r.json)
      if (path)
        notify(
          `Saved ${r.settings} setting(s), ${r.templates} template(s) and ${r.hashtagSets} hashtag set(s) to ${path.split(/[\\/]/).pop()}`,
        )
    } catch (err) {
      notify(errorText(err), 'warn')
    }
  }

  return (
    <Card title="Move to a new computer" testId="move-settings">
      <p className="mb-2 text-muted">
        Export your publishing settings, posting times, caption templates, hashtag sets and series settings to
        a file, and import it on the other computer. No passwords, tokens or storage keys go in the file: log
        in to Facebook and Instagram again there. To move everything, including the library, restore a backup
        file instead.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button icon={<Upload size={14} />} data-testid="settings-export" onClick={() => void exportFile()}>
          Export settings…
        </Button>
        <Button
          icon={<Download size={14} />}
          data-testid="settings-import"
          onClick={() =>
            void platform.publishing
              .openSettingsFile()
              .then((c) => c !== null && setContent(c))
              .catch((err: unknown) => notify(errorText(err), 'warn'))
          }
        >
          Import settings…
        </Button>
      </div>
      {content !== null && (
        <ImportSettingsDialog content={content} labelOf={labelOf} onClose={() => setContent(null)} />
      )}
    </Card>
  )
}

function ImportSettingsDialog({
  content,
  labelOf,
  onClose,
}: {
  content: string
  labelOf: (key: string) => string
  onClose: () => void
}) {
  const [preview, setPreview] = useState<SettingsImportView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  const notify = useUiStore((s) => s.notify)
  useEffect(() => {
    pub('importSettings', { content, apply: false })
      .then(setPreview)
      .catch((err: unknown) => setError(errorText(err)))
  }, [content])

  const nothing =
    preview !== null &&
    !preview.settings.length &&
    !preview.templates.added.length &&
    !preview.templates.replaced.length &&
    !preview.hashtagSets.added.length &&
    !preview.hashtagSets.replaced.length &&
    !preview.series

  const apply = async () => {
    setWorking(true)
    try {
      await pub('importSettings', { content, apply: true })
      notify('Imported the settings. A backup was made first: restore “Before an import” to undo.')
      onClose()
    } catch (err) {
      setError(errorText(err))
      setWorking(false)
    }
  }

  const names = (list: string[]) =>
    list.length > 4 ? `${list.slice(0, 4).join(', ')} and ${list.length - 4} more` : list.join(', ')

  return (
    <Modal
      title="Import settings"
      onClose={onClose}
      testId="import-settings-dialog"
      footer={
        <>
          <Button className="ml-auto" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            data-testid="import-settings-apply"
            disabled={!preview || nothing || working}
            onClick={() => void apply()}
          >
            Import
          </Button>
        </>
      }
    >
      {error && <ErrorNote>{error}</ErrorNote>}
      {!preview && !error && <Spinner />}
      {preview && (
        <div className="grid gap-3 text-[13px]" data-testid="import-settings-preview">
          {preview.exportedAt && <p className="text-muted">Exported {when(preview.exportedAt)}.</p>}
          {nothing && <p>Everything in the file is already the same here.</p>}
          {preview.settings.length > 0 && (
            <ul className="grid gap-1" data-testid="import-settings-changes">
              {preview.settings.map((s) => (
                <li key={s.key} className="flex justify-between gap-3">
                  <span className="text-muted">
                    {s.key === 'notifications' ? 'Notifications' : labelOf(s.key)}
                  </span>
                  <span className="min-w-0 truncate text-right">
                    <span className="text-faint">{s.from || '—'} → </span>
                    {s.to || '—'}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {(preview.templates.added.length > 0 || preview.templates.replaced.length > 0) && (
            <p>
              Caption templates:
              {preview.templates.added.length > 0 && ` new ${names(preview.templates.added)}.`}
              {preview.templates.replaced.length > 0 &&
                ` Replaced (same name): ${names(preview.templates.replaced)}.`}
            </p>
          )}
          {(preview.hashtagSets.added.length > 0 || preview.hashtagSets.replaced.length > 0) && (
            <p>
              Hashtag sets:
              {preview.hashtagSets.added.length > 0 && ` new ${names(preview.hashtagSets.added)}.`}
              {preview.hashtagSets.replaced.length > 0 &&
                ` Replaced (same name): ${names(preview.hashtagSets.replaced)}.`}
            </p>
          )}
          {preview.series > 0 && <p>Settings of {preview.series} series.</p>}
          {preview.warnings.map((w) => (
            <p key={w} className="text-warn">
              {w}
            </p>
          ))}
          {preview.problems.length > 0 && (
            <div className="text-warn" data-testid="import-settings-problems">
              <p>Left as they are (they don’t fit this version):</p>
              <ul className="list-disc pl-5">
                {preview.problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-[12px] text-faint">A backup is made first, so the import can be undone.</p>
        </div>
      )}
    </Modal>
  )
}
