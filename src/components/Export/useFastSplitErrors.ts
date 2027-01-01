import { useEffect } from 'react'
import { AUDIO_NOT_COPYABLE } from '@shared/export'
import { fastSplitBlockers, offKeyframe } from '@/services/fastSplitRules'
import { useEditorStore } from '@/store/editorStore'
import { ensureKeyframes, useKeyframeStore } from '@/store/keyframeStore'

/** Everything that stops a fast split right now (shown in the drawer, and it blocks Export). */
export function useFastSplitErrors(): string[] {
  const project = useEditorStore((s) => s.project)
  const entry = useKeyframeStore((s) => (project.source ? s.byPath[project.source.path] : undefined))
  const fast = project.export.mode === 'copy'
  const source = project.source

  useEffect(() => {
    if (fast && source) void ensureKeyframes(source.path)
  }, [fast, source])

  if (!fast || !source) return []
  const errors = fastSplitBlockers(project)
  if (!entry || entry.state === 'loading') return [...errors, 'Checking the video’s keyframes…']
  if (entry.state === 'error') return [...errors, entry.error ?? 'Could not read the keyframes']
  const info = entry.info!
  if (!info.copyable) return [...errors, info.reason ?? 'This video can’t be split without re-encoding']
  if (project.export.includeAudio && info.audioCopyable === false) errors.push(AUDIO_NOT_COPYABLE)
  const off = offKeyframe(project.splits, info.keyframes)
  if (off.length) errors.push(`${off.length} cut${off.length === 1 ? ' is' : 's are'} not on a keyframe.`)
  return errors
}
