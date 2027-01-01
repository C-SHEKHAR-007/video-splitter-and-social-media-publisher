import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { launchApp, type AppHandle } from './app'

// Closing the window with posts scheduled, on a desktop that shows no tray icon (stock GNOME): the app
// says it keeps running and offers to quit, instead of running on unseen.
let h: AppHandle
afterAll(async () => {
  await h?.close().catch(() => {})
})

/** What the next "keeps running" question answers; the questions asked are kept. */
const answer = (button: number) =>
  h.app.evaluate(({ dialog }, response) => {
    const g = globalThis as unknown as { asked: string[] }
    g.asked ??= []
    dialog.showMessageBox = (async (options: Electron.MessageBoxOptions) => {
      g.asked.push(options.message)
      return { response, checkboxChecked: false }
    }) as unknown as typeof dialog.showMessageBox
  }, button)
const closeWindow = () => h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close())
const asked = () => h.app.evaluate(() => (globalThis as unknown as { asked: string[] }).asked.length)

describe('closing the window without a tray', () => {
  it('asks, keeps running or quits', async () => {
    // (Empty: this test is about the real way of quitting.)
    h = await launchApp({
      start: 'home',
      env: { REEL_MOCK_META: '1', REEL_TEST_NO_TRAY: '1', REEL_QUIT_WITHOUT_ASKING: '' },
    })
    const video = join(h.home, 'clip.mp4')
    execFileSync('ffmpeg', [
      ...['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=540x960:r=24:d=5'],
      ...['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', video],
    ])
    await h.app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [path],
      })) as unknown as typeof dialog.showOpenDialog
    }, video)
    await h.page.evaluate(async () => {
      type Row = { id: number; version: number; durationS: number | null }
      const { publishing } = (
        window as unknown as {
          reel: {
            publishing: {
              pickVideos: () => Promise<string[]>
              call: (m: string, p: unknown) => Promise<unknown>
            }
          }
        }
      ).reel
      await publishing.call('addVideos', { paths: await publishing.pickVideos(), copy: false })
      for (let i = 0; i < 100; i++) {
        const [v] = ((await publishing.call('listVideos', {})) as { items: Row[] }).items
        if (v?.durationS) {
          const scheduledAt = new Date(Date.now() + 5 * 86_400_000).toISOString()
          await publishing.call('bulkUpdate', { ids: [v.id], patch: { action: 'SCHEDULE', scheduledAt } })
          return
        }
        await new Promise((r) => setTimeout(r, 200))
      }
      throw new Error('the video was not added')
    })

    await answer(0)
    await closeWindow()
    await expect.poll(asked, { timeout: 20_000 }).toBe(1)
    await new Promise((r) => setTimeout(r, 1000))
    expect(h.app.process().exitCode).toBeNull()

    // Opened again as from the app menu, closed again, and now: Quit.
    const again = h.app.waitForEvent('window')
    await h.app.evaluate(({ app }) => app.emit('activate'))
    await (await again).waitForLoadState('domcontentloaded')
    await answer(1)
    const exited = new Promise<void>((r) => h.app.process().once('exit', () => r()))
    await closeWindow()
    await exited
  }, 120_000)
})
