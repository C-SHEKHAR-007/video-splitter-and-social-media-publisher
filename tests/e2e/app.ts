import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron, type ElectronApplication, type Page } from 'playwright-core'
import { cleanSnapEnv } from '../../scripts/cleanSnapEnv.mjs'
import { ensureFixtures } from '../engine/helpers'

const ROOT = resolve(__dirname, '..', '..')

export interface AppHandle {
  app: ElectronApplication
  page: Page
  home: string
  /** Lines the main process printed (e.g. "[reel] sleep blocked (export)"). */
  logs: string[]
  close: () => Promise<void>
}

/**
 * Launches the built app with an isolated ~/.reel-studio and a clean desktop environment.
 * Pass `home` to reuse one across launches (it is then left for the caller to delete).
 */
export async function launchApp(
  opts: { home?: string; env?: Record<string, string>; start?: 'home' | 'studio' } = {},
): Promise<AppHandle> {
  ensureFixtures()
  const home = opts.home ?? mkdtempSync(join(tmpdir(), 'reel-e2e-'))
  const app = await electron.launch({
    args: [ROOT],
    env: {
      ...cleanSnapEnv(process.env),
      REEL_HOME: home,
      REEL_WORKSPACE: join(home, 'workspace'),
      REEL_QUIT_WITHOUT_ASKING: '1',
      ...opts.env,
    } as Record<string, string>,
  })
  const logs: string[] = []
  app.process().stdout?.on('data', (d: Buffer) => logs.push(...d.toString().split('\n').filter(Boolean)))
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  // The app opens on Home; most tests work in Studio.
  if ((opts.start ?? 'studio') === 'studio') {
    await page.waitForFunction(() => 'setMode' in ((window as unknown as { __reel?: object }).__reel ?? {}))
    await page.evaluate(() =>
      (window as unknown as { __reel: { setMode: (m: string) => void } }).__reel.setMode('studio'),
    )
  }
  return {
    app,
    page,
    home,
    logs,
    close: async () => {
      await app.close()
      if (!opts.home) rmSync(home, { recursive: true, force: true })
    },
  }
}

/** Makes the next native "open file" dialog return `path`. */
export async function stubOpenDialog(app: ElectronApplication, path: string): Promise<void> {
  await app.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [p],
    })) as unknown as typeof dialog.showOpenDialog
  }, path)
}

export async function importVideo(handle: AppHandle, path: string, expectedFrames: string): Promise<void> {
  await stubOpenDialog(handle.app, path)
  await handle.page
    .getByRole('button', { name: /Import video|Replace video|Choose a video/ })
    .first()
    .click()
  await handle.page
    .getByTestId('source-frames')
    .filter({ hasText: expectedFrames })
    .waitFor({ timeout: 15_000 })
  await handle.page.waitForFunction(
    () => document.querySelector<HTMLVideoElement>('[data-testid=preview-video]')!.readyState >= 2,
  )
}

export async function stageScale(page: Page): Promise<number> {
  return Number(await page.getByTestId('stage-canvas').getAttribute('data-scale'))
}

/** Moves focus off any input so global shortcuts apply. */
export async function blurInputs(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
}

export const screenshotDir = () => process.env['REEL_SCREENSHOT_DIR']

/** Makes the next native "save file" dialog return `path`. */
export async function stubSaveDialog(app: ElectronApplication, path: string): Promise<void> {
  await app.evaluate(({ dialog }, p) => {
    dialog.showSaveDialog = (async () => ({
      canceled: false,
      filePath: p,
    })) as unknown as typeof dialog.showSaveDialog
  }, path)
}

/** Picks a canvas preset in the Canvas panel (shown when nothing is selected). */
export async function setCanvas(
  page: Page,
  preset: 'original' | '9:16' | '16:9' | '1:1' | '4:5',
): Promise<void> {
  await page.keyboard.press('Escape')
  await page.getByTestId(`canvas-${preset}`).click()
}
