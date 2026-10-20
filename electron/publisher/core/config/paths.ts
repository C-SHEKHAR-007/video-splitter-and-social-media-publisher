import { join } from 'node:path'

/** Where publishing keeps its data: `<workspace>/publishing/`, so it moves with the workspace. */
export interface PublishingPaths {
  root: string
  db: string
  media: string
  /** Re-encoded copies for Instagram. */
  normalized: string
  thumbs: string
  logs: string
  logFile: string
  backups: string
  /** Token fallback when no OS keychain is available (0600). */
  credentialsFile: string
  /** Lock held by the running scheduler. */
  workerLock: string
}

export const PUBLISHING_DIR = 'publishing'
/** Mock Meta mode keeps its own data, so a demo Page never shows up in the real publishing data. */
export const MOCK_PUBLISHING_DIR = 'publishing-mock'

export function publishingPaths(workspaceRoot: string, dir = PUBLISHING_DIR): PublishingPaths {
  const root = join(workspaceRoot, dir)
  return {
    root,
    db: join(root, 'publishing.db'),
    media: join(root, 'media'),
    normalized: join(root, 'media', 'normalized'),
    thumbs: join(root, 'media', 'thumbs'),
    logs: join(root, 'logs'),
    logFile: join(root, 'logs', 'publisher.log'),
    backups: join(root, 'backups'),
    credentialsFile: join(root, 'credentials.json'),
    workerLock: join(root, 'worker.lock'),
  }
}
