import { readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { screen, type BrowserWindow, type Rectangle } from 'electron'
import { appRoot } from './engine/appDirs'

interface WindowState {
  bounds: Rectangle
  maximized: boolean
}

const file = () => join(appRoot(), 'window.json')

/** The last window bounds, if they still fit on a connected display. */
export function loadWindowState(): WindowState | null {
  try {
    const state = JSON.parse(readFileSync(file(), 'utf8')) as WindowState
    const visible = screen.getAllDisplays().some((d) => {
      const a = d.workArea
      const b = state.bounds
      return b.x < a.x + a.width && b.x + b.width > a.x && b.y < a.y + a.height && b.y + b.height > a.y
    })
    return visible ? state : null
  } catch {
    return null
  }
}

export function trackWindowState(win: BrowserWindow): void {
  let timer: NodeJS.Timeout | undefined
  const save = () => {
    if (win.isDestroyed()) return
    const state: WindowState = { bounds: win.getNormalBounds(), maximized: win.isMaximized() }
    void mkdir(appRoot(), { recursive: true }).then(() => writeFile(file(), JSON.stringify(state)))
  }
  const debounced = () => {
    clearTimeout(timer)
    timer = setTimeout(save, 400)
  }
  win.on('resize', debounced)
  win.on('move', debounced)
  win.on('close', save)
}
