/** Waits between tries: a disk that mounts late after login is usually there within a minute. */
const RETRY_MS = [2_000, 5_000, 10_000, 30_000]
/** Told to the user only when it lasts: a few seconds after login is normal. */
const TELL_AFTER_TRIES = 3

/**
 * Opens the publishing data, and keeps trying when it can't be (the workspace is on a disk that isn't
 * mounted yet, say). Scheduled posts go out from here, so giving up would quietly stop them.
 */
export class WorkspaceOpener {
  /** Why the data isn't open; null when it is (or nothing was opened yet). */
  error: string | null = null
  private timer: NodeJS.Timeout | undefined
  private tries = 0
  private told = false

  constructor(
    private readonly openData: (root: string) => void,
    /** A lasting problem; null when the data opened after failing at first. */
    private readonly onProblem: (error: string | null) => void,
  ) {}

  /** Opens it now; throws when that fails (and goes on trying in the background). */
  open(root: string): void {
    this.stop()
    this.tries = 0
    this.attempt(root)
    if (this.error) throw new Error(this.error)
  }

  /** No more tries (closing, or another workspace is next). */
  stop(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
  }

  private attempt(root: string): void {
    try {
      this.openData(root)
      this.error = null
      if (this.tries) this.onProblem(null)
      this.tries = 0
      this.told = false
    } catch (err) {
      this.error = (err as Error).message
      this.tries += 1
      if (this.tries >= TELL_AFTER_TRIES && !this.told) {
        this.told = true
        this.onProblem(this.error)
      }
      const wait = RETRY_MS[Math.min(this.tries, RETRY_MS.length) - 1]!
      this.timer = setTimeout(() => this.attempt(root), wait)
    }
  }
}
