import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SAVE_TIMEOUT_MS, SaveGate, type SavePage } from '../../electron/saveGate'

/** A window as Electron behaves: close() asks its listeners, then it is gone. */
class FakeWindow extends EventEmitter {
  gone = false
  webContents: SavePage & { crashed: boolean } = {
    crashed: false,
    isDestroyed: () => this.gone,
    isCrashed() {
      return this.crashed
    },
  }
  isDestroyed = () => this.gone
  close(): void {
    const event = { prevented: false, preventDefault: () => void (event.prevented = true) }
    this.emit('close', event)
    if (!event.prevented) this.gone = true
  }
}

const quitEvent = () => {
  const e = { defaultPrevented: false, preventDefault: () => void (e.defaultPrevented = true) }
  return e
}
const settle = () => vi.advanceTimersByTimeAsync(0)

describe('saving before a window closes', () => {
  let asked: number[]
  let gate: SaveGate<SavePage>
  let win: FakeWindow
  let quits: number
  /** app.quit(): before-quit, then the windows close. */
  const quit = (question = false) => {
    const e = quitEvent()
    if (question) e.preventDefault()
    gate.onBeforeQuit(e, [win], quit)
    if (e.defaultPrevented) return
    quits++
    if (!win.gone) win.close()
  }

  beforeEach(() => {
    vi.useFakeTimers()
    asked = []
    quits = 0
    gate = new SaveGate<SavePage>((_page, id) => asked.push(id))
    win = new FakeWindow()
    gate.guardWindow(win)
    gate.pageReady(win.webContents)
  })
  afterEach(() => vi.useRealTimers())

  it('the X: waits for the page, then closes', async () => {
    win.close()
    win.close() // pressed twice: asked once
    await settle()
    expect([asked.length, win.gone]).toEqual([1, false])
    gate.answered(asked[0]!)
    await settle()
    expect(win.gone).toBe(true)
  })

  it('Quit (menu, tray, update): saves once, then quits', async () => {
    quit()
    await settle()
    expect([quits, win.gone]).toEqual([0, false])
    gate.answered(asked[0]!)
    await settle()
    expect([quits, win.gone, asked.length]).toEqual([1, true, 1])
  })

  it('a page that hangs, crashed or never loaded cannot block quitting', async () => {
    quit()
    await vi.advanceTimersByTimeAsync(SAVE_TIMEOUT_MS + 10)
    expect([quits, win.gone]).toEqual([1, true])

    for (const spoil of [
      (w: FakeWindow) => void (w.webContents.crashed = true),
      (w: FakeWindow) => gate.pageGone(w.webContents),
    ]) {
      win = new FakeWindow()
      gate.guardWindow(win)
      gate.pageReady(win.webContents)
      spoil(win)
      win.close()
      await settle()
      expect(win.gone).toBe(true)
    }
  })

  it('"Keep working" keeps the window, and its next close saves again', async () => {
    quit(true)
    await settle()
    expect([asked.length, quits, win.gone]).toEqual([0, 0, false])
    win.close()
    await settle()
    expect([asked.length, win.gone]).toEqual([1, false])
  })
})
