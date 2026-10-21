import type { ProjectPublishing } from '@shared/publishing'
import { usePublishQuery } from '@/store/publishStore'
import { useWorkspaceStore } from '@/store/workspaceStore'
import { projectRel } from '@/components/Publish/format'

export function useProjectPublishing(projectDir: string | null): ProjectPublishing | null {
  const root = useWorkspaceStore((s) => s.root)
  const rel = projectRel(projectDir, root)
  const { data } = usePublishQuery(
    'projectPublishing',
    { project: rel ?? '' },
    { live: 'videos', enabled: rel !== null },
  )
  return rel && data?.parts ? data : null
}
