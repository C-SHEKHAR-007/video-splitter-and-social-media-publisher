/*
 * Save before closing: a closing window (X, Quit, tray, update hand-over) first asks its page to write
 * the project, so the last edits (autosave waits 2 s) aren't lost. A page that hangs or never loaded
 * can't block it: the wait is short. Framework-free (main passes its windows in), so it is tested alone.
 */

/** Long enough for a project full of images on a slow disk; short enough not to feel stuck. */
export const SAVE_TIMEOUT_MS = 3000

export interface SavePage {
  isDestroyed(): boolean
  isCrashed(): boolean
}

export interface SaveWindow<P extends SavePage> {
  webContents: P
  isDestroyed(): boolean
  close(): void
  on(event: 'close', listener: (event: { preventDefault(): void }) => void): unknown
}

export class SaveGate<P extends SavePage> {
  /** Pages that can save when asked (they subscribed). */
  private ready = new WeakSet<P>()
  private waiting = new Map<number, () => void>()
  private saving = new Map<P, Promise<void>>()
  private nextId = 1
  /** Windows that have just saved: their next close goes through. */
  private saved = new Set<SaveWindow<P>>()

  constructor(
    private ask: (page: P, id: number) => void,
    private timeoutMs = SAVE_TIMEOUT_MS,
  ) {}

  pageReady(page: P): void {
    this.ready.add(page)
  }

  /** It reloads or navigates: nobody is listening until it subscribes again. */
  pageGone(page: P): void {
    this.ready.delete(page)
  }

  /** The page's answer (saved, or it could not). */
  answered(id: number): void {
    this.waiting.get(id)?.()
  }

  /** Resolves once the page has saved, or after the timeout; never rejects. */
  save(page: P): Promise<void> {
    const running = this.saving.get(page)
    if (running) return running
    if (page.isDestroyed() || page.isCrashed() || !this.ready.has(page)) return Promise.resolve()
    const id = this.nextId++
    const job = new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, this.timeoutMs)
      this.waiting.set(id, () => {
        clearTimeout(timer)
        resolve()
      })
      this.ask(page, id)
    }).finally(() => {
      this.waiting.delete(id)
      this.saving.delete(page)
    })
    this.saving.set(page, job)
    return job
  }

  /** The window's X: save, then close. */
  guardWindow(win: SaveWindow<P>): void {
    win.on('close', (event) => {
      if (this.saved.delete(win)) return
      event.preventDefault()
      void this.save(win.webContents).then(() => {
        if (win.isDestroyed()) return
        this.saved.add(win)
        win.close()
      })
    })
  }

  /**
   * On before-quit, after the app's own questions: holds the quit until every window has saved, then
   * quits again. `defaultPrevented`: a question is open (or was answered "Keep working").
   */
  onBeforeQuit(
    event: { defaultPrevented: boolean; preventDefault(): void },
    windows: SaveWindow<P>[],
    quit: () => void,
  ): void {
    if (event.defaultPrevented) {
      // Not quitting after all: edits made from here on must be saved by the next close.
      this.saved.clear()
      return
    }
    const unsaved = windows.filter((w) => !w.isDestroyed() && !this.saved.has(w))
    if (!unsaved.length) return
    event.preventDefault()
    void Promise.all(unsaved.map((w) => this.save(w.webContents))).then(() => {
      for (const w of unsaved) if (!w.isDestroyed()) this.saved.add(w)
      quit()
    })
  }
}
