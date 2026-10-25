import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { listPackage } from '@electron/asar'
import { _electron as electron, type ElectronApplication, type Page } from 'playwright-core'
import { afterAll, describe, expect, it } from 'vitest'
import { cleanSnapEnv } from '../../scripts/cleanSnapEnv.mjs'
import { ensureFixtures, fixture, streams } from '../engine/helpers'

const ASAR = resolve(__dirname, '../../dist/linux-unpacked/resources/app.asar')
const homes: string[] = []

/** Runs the packaged app code with the dev Electron binary (the only one this machine's sandbox profile covers). */
async function launchPackaged(
  env: Record<string, string> = {},
): Promise<{ app: ElectronApplication; page: Page; home: string }> {
  ensureFixtures()
  const home = mkdtempSync(join(tmpdir(), 'reel-packaged-'))
  homes.push(home)
  const app = await electron.launch({
    args: [ASAR],
    env: {
      ...cleanSnapEnv(process.env),
      REEL_HOME: home,
      REEL_WORKSPACE: join(home, 'workspace'),
      REEL_QUIT_WITHOUT_ASKING: '1',
      ...env,
    } as Record<string, string>,
  })
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  return { app, page, home }
}

afterAll(() => {
  for (const h of homes) rmSync(h, { recursive: true, force: true })
})

describe.skipIf(!existsSync(ASAR))('packaged app (app.asar)', () => {
  it('starts the publisher process with its native modules (SQLite, keyring)', async () => {
    const files = listPackage(ASAR, { isPack: false })
    expect(files).toEqual(expect.arrayContaining(['/out/main/publisher.js']))
    const unpacked = resolve(ASAR, '..', 'app.asar.unpacked', 'node_modules')
    expect(existsSync(join(unpacked, 'better-sqlite3', 'prebuilds', 'linux-x64.node'))).toBe(true)
    // Mock Meta: nothing leaves the machine, tokens stay out of the keyring.
    const { app, page, home } = await launchPackaged({ REEL_MOCK_META: '1' })
    try {
      const health = (await page.evaluate(() =>
        (
          window as unknown as { reel: { publishing: { call: (m: string, p: unknown) => Promise<unknown> } } }
        ).reel.publishing.call('health', {}),
      )) as Array<{ name: string; status: string }>
      expect(health.find((c) => c.name === 'database')?.status).toBe('ok')
      // Mock Meta keeps its own data; the real publishing folder is never touched.
      expect(existsSync(join(home, 'workspace', 'publishing-mock', 'publishing.db'))).toBe(true)
      expect(existsSync(join(home, 'workspace', 'publishing'))).toBe(false)
    } finally {
      await app.close()
    }
  })

  it('contains the built app, the bundled emoji font, and nothing from src/ or tests/', () => {
    const files = listPackage(ASAR, { isPack: false })
    expect(files).toEqual(
      expect.arrayContaining([
        '/out/main/index.js',
        '/out/preload/index.js',
        '/out/renderer/index.html',
        '/package.json',
      ]),
    )
    expect(files.some((f) => /\/out\/renderer\/assets\/NotoColorEmoji-.*\.ttf$/.test(f))).toBe(true)
    expect(files.some((f) => /\/out\/renderer\/assets\/poppins-latin-800-normal-.*\.woff2$/.test(f))).toBe(
      true,
    )
    expect(files.some((f) => f.startsWith('/src/') || f.startsWith('/tests/'))).toBe(false)
    expect(files.some((f) => f.startsWith('/node_modules/zod/'))).toBe(true)
  })

  it('launches, imports a video and exports a frame-exact part', async () => {
    const { app, page, home } = await launchPackaged()
    // The part lands in the project's newest run folder in the workspace.
    const exportsDir = join(home, 'workspace', 'projects', 'burned_1080p2997', 'exports')
    const part = () => {
      const run = existsSync(exportsDir) ? readdirSync(exportsDir)[0] : undefined
      return run ? join(exportsDir, run, 'burned_1080p2997_part_01.mp4') : ''
    }
    try {
      await app.evaluate(({ dialog }, p) => {
        dialog.showOpenDialog = (async () => ({
          canceled: false,
          filePaths: [p],
        })) as unknown as typeof dialog.showOpenDialog
      }, fixture('burned_1080p2997.mp4'))
      // The app opens on Home; "Start from a video" takes the video into Studio.
      await page.getByTestId('home-start').click()
      await page.getByTestId('source-frames').filter({ hasText: '899' }).waitFor({ timeout: 20_000 })
      await page.getByRole('button', { name: 'Text', exact: true }).click()
      await page.getByTestId('text-input').fill('Part {part}/{total} 🔥')
      await page.keyboard.press('Escape')
      await page.getByTestId('export-part-button').click()
      await expect
        .poll(
          () => {
            const file = part()
            return existsSync(file) && streams(file).find((s) => s.codec_type === 'video')?.nb_frames
          },
          { timeout: 120_000 },
        )
        .toBe('899')
      // The video was copied into the project; the export read the copy.
      expect(existsSync(join(exportsDir, '..', 'source', 'burned_1080p2997.mp4'))).toBe(true)
      expect(await page.evaluate(() => document.fonts.check('80px "Reel Emoji"', '🔥'))).toBe(true)
    } finally {
      await app.close()
    }
  })

  it('shows the ffmpeg setup screen when ffmpeg is missing', async () => {
    const { app, page } = await launchPackaged({ REEL_FFMPEG: '/nonexistent/ffmpeg' })
    try {
      await page.getByTestId('engine-setup').waitFor()
      expect(await page.getByTestId('engine-ffmpeg').getAttribute('data-ok')).toBe('false')
      expect(await page.getByTestId('engine-ffprobe').getAttribute('data-ok')).toBe('true')
      expect(await page.getByText('sudo apt install ffmpeg').count()).toBe(1)
    } finally {
      await app.close()
    }
  })

  it('remembers the window size between launches', async () => {
    const { app, home } = await launchPackaged()
    // Window managers may ignore a resize sent right after the window appears: ask until it takes.
    await expect
      .poll(
        () =>
          app.evaluate(async ({ BrowserWindow }) => {
            const win = BrowserWindow.getAllWindows()[0]!
            win.setBounds({ x: 40, y: 40, width: 1300, height: 820 })
            await new Promise((r) => setTimeout(r, 300))
            return win.getBounds().width
          }),
        { timeout: 10_000 },
      )
      .toBeLessThanOrEqual(1302)
    await new Promise((r) => setTimeout(r, 800))
    await app.close()
    const second = await electron.launch({
      args: [ASAR],
      env: {
        ...cleanSnapEnv(process.env),
        REEL_HOME: home,
        REEL_WORKSPACE: join(home, 'workspace'),
        REEL_QUIT_WITHOUT_ASKING: '1',
      } as Record<string, string>,
    })
    try {
      await second.firstWindow()
      const bounds = await second.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0]!.getBounds(),
      )
      // The window manager may round by a pixel.
      expect(Math.abs(bounds.width - 1300)).toBeLessThanOrEqual(2)
      expect(Math.abs(bounds.height - 820)).toBeLessThanOrEqual(2)
    } finally {
      await second.close()
    }
  })
})
