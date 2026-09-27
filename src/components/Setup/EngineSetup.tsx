import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { CheckCircle2, Loader2, XCircle } from 'lucide-react'
import type { EngineStatus, ToolStatus } from '@shared/engine'
import { platform } from '@/platform'
import { BrandIcon } from '../Brand/Logo'

/**
 * Blocks the editor until ffmpeg and ffprobe work (PLAN §12 Phase 8): explains how to install them,
 * or lets the user point at the binaries.
 */
export function EngineGate({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<EngineStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [checking, setChecking] = useState(true)

  const check = async () => {
    setChecking(true)
    setError(null)
    try {
      setStatus(await platform.engineStatus())
    } finally {
      setChecking(false)
    }
  }

  useEffect(() => {
    void platform
      .engineStatus()
      .then(setStatus)
      .finally(() => setChecking(false))
  }, [])

  if (status && status.ffmpeg.ok && status.ffprobe.ok) return <>{children}</>
  if (!status) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-muted">
        <Loader2 size={16} className="animate-spin" /> Checking ffmpeg…
      </div>
    )
  }

  const pick = async (kind: 'ffmpeg' | 'ffprobe') => {
    setError(null)
    try {
      setStatus(await platform.pickEngineBinary(kind))
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
          : String(err),
      )
    }
  }

  return (
    <div className="flex h-full items-center justify-center p-8" data-testid="engine-setup">
      <div className="w-[560px] rounded-lg border border-line bg-panel p-6 shadow-2xl">
        <div className="mb-4 flex items-center gap-2">
          <BrandIcon size={40} />
          <h1 className="text-[17px] font-semibold">Reel Studio needs ffmpeg</h1>
        </div>
        <p className="mb-4 text-muted">
          Reel Studio renders your parts with ffmpeg, which runs on this computer. Nothing is uploaded.
          Install it, then press Retry.
        </p>
        <pre className="mb-4 rounded-md bg-app px-3 py-2 font-mono text-[13px] text-fg">
          sudo apt install ffmpeg
        </pre>
        <ToolRow name="ffmpeg" tool={status.ffmpeg} onPick={() => void pick('ffmpeg')} />
        <ToolRow name="ffprobe" tool={status.ffprobe} onPick={() => void pick('ffprobe')} />
        {error && <p className="mt-3 text-red-400">{error}</p>}
        <div className="mt-5 flex justify-end">
          <button
            type="button"
            data-testid="engine-retry"
            className="bg-brand-gradient h-8 rounded-md px-4 font-medium text-white"
            onClick={() => void check()}
          >
            {checking ? 'Checking…' : 'Retry'}
          </button>
        </div>
      </div>
    </div>
  )
}

function ToolRow({ name, tool, onPick }: { name: string; tool: ToolStatus; onPick: () => void }) {
  return (
    <div className="mb-2 flex items-center gap-2" data-testid={`engine-${name}`} data-ok={tool.ok}>
      {tool.ok ? (
        <CheckCircle2 size={15} className="text-emerald-400" />
      ) : (
        <XCircle size={15} className="text-red-400" />
      )}
      <span className="w-16 font-medium">{name}</span>
      <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-faint" title={tool.path}>
        {tool.ok ? tool.version : `not found (${tool.path})`}
      </span>
      {!tool.ok && (
        <button
          type="button"
          className="h-7 rounded-md border border-line bg-raised px-2 text-[12px]"
          onClick={onPick}
        >
          Choose…
        </button>
      )}
    </div>
  )
}
