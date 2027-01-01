import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fixture } from '../engine/helpers'
import { blurInputs, importVideo, launchApp, type AppHandle } from './app'

// A walk through every screen at the smallest window the app allows (1280×800 outside), with mock Meta.
// It fails on layout gaps a user would see: anything wider than the window, a header that doesn't fit
// or wraps, controls cut off, page errors. REEL_SCREENSHOT_DIR=<dir> saves each screen as ui-<name>.png.
let h: AppHandle
let page: Page
const errors: string[] = []
const problems: string[] = []
const shots = process.env['REEL_SCREENSHOT_DIR']

/** Waits for loading placeholders to go, then checks the layout and takes the screenshot. */
async function audit(name: string): Promise<void> {
  await expect.poll(() => page.getByText(/^Loading…$|^Loading\.\.\.$/).count(), { timeout: 15_000 }).toBe(0)
  await page.waitForTimeout(250) // transitions settle
  const found = await page.evaluate(() => {
    const out: string[] = []
    const doc = document.documentElement
    if (doc.scrollWidth > doc.clientWidth + 1) out.push(`page is ${doc.scrollWidth}px wide`)
    const header =
      document.querySelector<HTMLElement>('[data-testid=app-header]') ?? document.querySelector('header')
    if (header) {
      const box = header.getBoundingClientRect()
      if (header.scrollWidth > header.clientWidth + 1) out.push('header content overflows')
      if (box.height > 52) out.push(`header is ${Math.round(box.height)}px tall`)
      for (const el of header.querySelectorAll<HTMLElement>('button, a, [data-testid]')) {
        // Menus and dialogs rendered from the header float over the page; they are not header items.
        let floating = false
        for (let p: HTMLElement | null = el; p && p !== header; p = p.parentElement) {
          const pos = getComputedStyle(p).position
          if (pos === 'fixed' || pos === 'absolute') floating = true
        }
        const r = el.getBoundingClientRect()
        if (floating || r.width === 0) continue
        if (r.height > 40) out.push(`header item wraps: “${el.textContent?.trim().slice(0, 30)}”`)
        if (r.right > box.right + 1 || r.left < box.left - 1)
          out.push(`header item cut off: “${el.textContent?.trim().slice(0, 30)}”`)
      }
      // Header controls drawn over one another (a squeezed row overflows under its neighbour).
      const items = [...header.querySelectorAll<HTMLElement>('button')].filter((el) => {
        for (let p: HTMLElement | null = el; p && p !== header; p = p.parentElement) {
          const pos = getComputedStyle(p).position
          if (pos === 'fixed' || pos === 'absolute') return false
        }
        return el.getBoundingClientRect().width > 0
      })
      for (let i = 0; i < items.length; i++)
        for (let j = i + 1; j < items.length; j++) {
          const a = items[i]!.getBoundingClientRect()
          const b = items[j]!.getBoundingClientRect()
          if (items[i]!.contains(items[j]!) || items[j]!.contains(items[i]!)) continue
          if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)
            out.push(
              `header items overlap: “${items[i]!.textContent?.trim().slice(0, 20)}” / “${items[j]!.textContent?.trim().slice(0, 20)}”`,
            )
        }
    }
    // Buttons whose label doesn't fit (clipped text without an ellipsis).
    for (const b of document.querySelectorAll<HTMLElement>('button')) {
      const r = b.getBoundingClientRect()
      if (r.width === 0 || r.height === 0) continue
      const style = getComputedStyle(b)
      if (
        style.overflow === 'hidden' &&
        b.scrollWidth > b.clientWidth + 2 &&
        style.textOverflow !== 'ellipsis'
      )
        out.push(`clipped button: “${b.textContent?.trim().slice(0, 30)}”`)
    }
    return out
  })
  for (const f of found) problems.push(`${name}: ${f}`)
  if (shots) {
    mkdirSync(shots, { recursive: true })
    await page.screenshot({ path: join(shots, `ui-${name}.png`) })
  }
}

/**
 * Light theme: every visible text must stand out from what is behind it (WCAG contrast ≥ 3:1), and no
 * sizeable dark-only surface may be left on the light page (video, canvas and images aside).
 */
async function lightAudit(name: string): Promise<void> {
  await audit(`light-${name}`)
  const found = await page.evaluate(() => {
    const out: string[] = []
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const rgba = (css: string): [number, number, number, number] => {
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = '#000'
      ctx.fillStyle = css
      ctx.fillRect(0, 0, 1, 1)
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
      return [r!, g!, b!, a! / 255]
    }
    const over = (top: number[], under: number[]) =>
      top.slice(0, 3).map((c, i) => c * top[3]! + under[i]! * (1 - top[3]!))
    const lum = (c: number[]) => {
      const [r, g, b] = c.map((v) => {
        const x = v / 255
        return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
    }
    const media = 'video, canvas, img, svg, [data-media]'
    const panel = rgba(getComputedStyle(document.documentElement).getPropertyValue('--color-panel').trim())
    const app = rgba(getComputedStyle(document.documentElement).getPropertyValue('--color-app').trim())
    /** The colour behind an element: translucent layers over the first opaque one; null when unknowable. */
    const behind = (el: Element): number[] | null => {
      const layers: number[][] = []
      const box = el.getBoundingClientRect()
      const [cx, cy] = [box.left + box.width / 2, box.top + box.height / 2]
      for (let p: Element | null = el; p; p = p.parentElement) {
        const st = getComputedStyle(p)
        // Only what the text actually sits on counts (a label can hang outside a 1px tick mark).
        const pr = p.getBoundingClientRect()
        const under = cx >= pr.left && cx <= pr.right && cy >= pr.top && cy <= pr.bottom
        if (!under) continue
        if (Number(st.opacity) < 0.99) return null // fading in, or disabled
        if (st.backgroundImage !== 'none') {
          if (p.classList.contains('glass')) layers.push([...panel.slice(0, 3), 0.9])
          else return null // a gradient: no single colour to measure against
        }
        const c = rgba(st.backgroundColor)
        if (c[3] > 0) layers.push(c)
        if (c[3] >= 0.99) break
      }
      let base = app.slice(0, 3)
      for (const l of layers.reverse()) base = over(l, base)
      return base
    }
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      if (el.closest(media)) continue
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())
      if (!own) continue
      const r = el.getBoundingClientRect()
      if (r.width === 0 || r.height === 0 || r.bottom < 0 || r.top > innerHeight) continue
      const st = getComputedStyle(el)
      if (st.visibility === 'hidden') continue
      const fg = rgba(st.color)
      if (fg[3] < 0.05) continue // gradient text (background-clip)
      const bg = behind(el)
      if (!bg) continue
      const text = over(fg, bg)
      const [a, b] = [lum(text), lum(bg)].sort((x, y) => y - x)
      const ratio = (a! + 0.05) / (b! + 0.05)
      if (ratio < 3) out.push(`low contrast ${ratio.toFixed(2)}: “${el.textContent!.trim().slice(0, 40)}”`)
    }
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      if (el.matches(media) || el.closest(media) || el.querySelector('video, canvas')) continue
      const r = el.getBoundingClientRect()
      if (r.width * r.height < 1500 || r.bottom < 0 || r.top > innerHeight) continue
      const c = rgba(getComputedStyle(el).backgroundColor)
      if (c[3] >= 0.6 && lum(c) < 0.06) out.push(`dark surface (${el.className.toString().slice(0, 60)})`)
    }
    return [...new Set(out)]
  })
  for (const f of found) problems.push(`light-${name}: ${f}`)
}

const call = <T>(method: string, params: unknown = {}) =>
  page.evaluate(
    ([m, p]) =>
      (
        window as unknown as { reel: { publishing: { call: (m: string, p: unknown) => Promise<unknown> } } }
      ).reel.publishing.call(m as string, p) as Promise<unknown>,
    [method, params] as const,
  ) as Promise<T>

beforeAll(async () => {
  h = await launchApp({ env: { REEL_MOCK_META: '1' } })
  page = h.page
  page.on('pageerror', (err) => errors.push(String(err.stack)))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await h.app.evaluate(async ({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]!
    if (win.isMaximized()) win.unmaximize()
    if (win.isFullScreen()) win.setFullScreen(false)
    win.setBounds({ x: 40, y: 40, width: 1280, height: 800 })
    await new Promise((r) => setTimeout(r, 500))
    win.setContentSize(1280, 800) // no system title bar: the content is the whole window
  })
  // The window's minimum size (electron/window.ts).
  await page.waitForFunction(() => window.innerWidth <= 1281)
})
afterAll(async () => {
  await h?.close()
})

describe('UI tour at 1280×800', () => {
  it('the header is the title bar: draggable, with room for the window buttons', async () => {
    // The window reports the buttons' area a moment after it shows, and the header lays out
    // around it a frame later; a busy machine can split the two.
    await page.waitForFunction(() => {
      const wco = (navigator as { windowControlsOverlay?: { getTitlebarAreaRect(): DOMRect } })
        .windowControlsOverlay
      const area = wco?.getTitlebarAreaRect()
      if (window.innerWidth !== 1280) return false // still taking its size
      if (area === undefined || area.width <= 0 || area.x + area.width >= window.innerWidth - 60) return false
      const buttons = document.querySelectorAll('[data-testid=app-header] button')
      const last = buttons[buttons.length - 1]
      return last !== undefined && last.getBoundingClientRect().right <= area.x + area.width
    })
    const bar = await page.evaluate(() => {
      const header = document.querySelector<HTMLElement>('[data-testid=app-header]')!
      const wco = (
        navigator as { windowControlsOverlay?: { visible: boolean; getTitlebarAreaRect(): DOMRect } }
      ).windowControlsOverlay
      const area = wco?.getTitlebarAreaRect()
      const last = [...header.querySelectorAll('button')].at(-1)!.getBoundingClientRect()
      return {
        overlay: wco?.visible ?? false,
        free: area ? area.x + area.width : window.innerWidth,
        lastButtonRight: last.right,
        drag:
          getComputedStyle(header).getPropertyValue('-webkit-app-region') ||
          getComputedStyle(header).getPropertyValue('app-region'),
        buttonDrag:
          getComputedStyle(header.querySelector('button')!).getPropertyValue('-webkit-app-region') ||
          getComputedStyle(header.querySelector('button')!).getPropertyValue('app-region'),
      }
    })
    expect(bar.overlay).toBe(true)
    expect(bar.free).toBeLessThan(1280 - 60) // the window buttons take the right end
    expect(bar.lastButtonRight).toBeLessThanOrEqual(bar.free)
    expect(bar.drag).toBe('drag')
    expect(bar.buttonDrag).toBe('no-drag')
  })

  it('Studio: home, editor, export drawer', async () => {
    await page.getByTestId('welcome').waitFor()
    await audit('studio-home')
    await page.getByTestId('welcome-blank').click()
    await page.getByTestId('stage-import').waitFor()
    await audit('studio-blank-canvas')
    await importVideo(h, fixture('burned_1080p2997.mp4'), '899')
    await page.getByTestId('preset-fb-ig-reel').click()
    await page.getByTestId('auto-split-button').click()
    await page.getByTestId('auto-split-seconds').fill('10')
    await page.getByTestId('auto-split-apply').click()
    await expect.poll(() => page.getByTestId('part-card').count()).toBe(3)
    await page.getByRole('button', { name: 'Text', exact: true }).click()
    await page.getByTestId('text-input').fill('Part {part}/{total}')
    await blurInputs(page)
    await audit('studio-editor')
    await page.keyboard.press('Escape')
    await audit('studio-canvas-panel')

    await page.keyboard.press('Control+e')
    await page.getByTestId('after-export-enabled').check()
    await page.getByTestId('checks-ok').waitFor({ timeout: 30_000 })
    await audit('studio-export')
    await page.getByTestId('export-start').click()
    await page.getByRole('button', { name: 'Close export' }).click()
    await page.getByTestId('export-status').waitFor({ timeout: 30_000 })
    await audit('studio-exporting')
    await expect
      .poll(
        () =>
          page.evaluate(() =>
            (
              window as unknown as { __reel: { queue: () => { running: boolean; jobs: unknown[] } } }
            ).__reel.queue(),
          ),
        { timeout: 180_000 },
      )
      .toMatchObject({ running: false, jobs: expect.arrayContaining([expect.anything()]) })
    await page.keyboard.press('Control+e')
    await audit('studio-export-done')
    await page.getByRole('button', { name: 'Close export' }).click()
    await expect
      .poll(async () => (await call<{ total: number }>('listVideos', {})).total, { timeout: 30_000 })
      .toBe(3)
  }, 240_000)

  it('Studio dialogs', async () => {
    await page.getByTestId('history-button').click()
    await page.getByTestId('history-dialog').waitFor()
    await audit('studio-history')
    await page.keyboard.press('Escape')
    await page.getByTestId('templates-button').click()
    await page.getByTestId('template-picker').waitFor()
    await audit('studio-templates')
    await page.getByRole('button', { name: 'Close templates' }).click()
    await page.keyboard.press('?')
    await page.getByTestId('shortcuts').waitFor()
    await audit('studio-shortcuts')
    await page.keyboard.press('Escape')
  })

  it('Publish: every screen', async () => {
    await page.getByTestId('mode-publish').click()
    await page.getByTestId('publish-nav-instagram').click()
    await page.getByTestId('ig-way-direct').click()
    await audit('publish-instagram-connect')
    await page.getByTestId('publish-nav-facebook').click()
    await page.getByTestId('connect-facebook').click()
    await page.getByTestId('facebook-card').filter({ hasText: 'Mock Page' }).waitFor({ timeout: 20_000 })
    await page.getByTestId('publish-nav-instagram').click()
    await page.getByTestId('link-instagram-page').click()
    await page.getByTestId('instagram-card').filter({ hasText: 'mock.reels' }).waitFor({ timeout: 15_000 })
    for (const screen of [
      'home',
      'facebook',
      'series',
      'queue',
      'library',
      'calendar',
      'instagram',
      'jobs',
      'activity',
      'analytics',
      'settings',
    ]) {
      await page.getByTestId(`publish-nav-${screen}`).click()
      await audit(`publish-${screen}`)
    }
  })

  it('Publish: panels and dialogs', async () => {
    await page.getByTestId('publish-nav-library').click()
    await page.getByTestId('publish-video-row').first().click()
    await page.getByTestId('video-panel').filter({ hasText: 'Facebook' }).waitFor({ timeout: 15_000 })
    await audit('publish-video-panel')
    await page.keyboard.press('Escape')
    await call('updateSettings', { values: { MIN_UPLOAD_GAP_SECONDS: '0' } })
    await page.getByTestId('publish-nav-queue').click()
    await page.getByTestId('open-publish-plan').click()
    await page
      .getByTestId('publish-plan')
      .filter({ hasText: 'Schedule on Facebook' })
      .waitFor({ timeout: 15_000 })
    await audit('publish-plan')
    await page.getByTestId('publish-confirm').click()
    await page.getByTestId('job-panel').filter({ hasText: 'succeeded' }).waitFor({ timeout: 60_000 })
    await audit('publish-job-panel')
    await page.keyboard.press('Escape')
    await page.getByTestId('jobs-dock').click()
    await page.getByTestId('jobs-dock-panel').waitFor()
    await audit('jobs-dock')
    await page.keyboard.press('Escape')
  })

  it('back in Studio, everything is where it was', async () => {
    await page.getByTestId('mode-studio').click()
    await expect.poll(() => page.getByTestId('part-publishing').count(), { timeout: 10_000 }).toBe(3)
    await audit('studio-badges')
  })

  it('Home: live numbers from Studio and Publish, and the way into each', async () => {
    await page.getByTestId('mode-home').click()
    await page.getByTestId('home').waitFor()
    await expect.poll(() => page.getByTestId('home-project').count()).toBeGreaterThan(0)
    await expect.poll(() => page.getByTestId('home-countdown').textContent()).toMatch(/\d\d:\d\d/)
    await page.waitForTimeout(1000) // count-ups and entrance animations settle
    await audit('home')
    await page.getByTestId('home-go-publish').click()
    await page.getByTestId('publish-app').waitFor()
    await page.getByTestId('mode-home').click()
    await page.getByTestId('home-go-studio').click()
    await expect.poll(() => page.getByTestId('studio').isVisible()).toBe(true)
  })

  it('switches tabs with Ctrl+1 / 2 / 3, and Studio keys do nothing outside Studio', async () => {
    const layers = () =>
      page.evaluate(
        () => (window as unknown as { __reel: { layers: () => unknown[] } }).__reel.layers().length,
      )
    await page.getByTestId('layer-row').first().click()
    await blurInputs(page)
    const before = await layers()
    await page.keyboard.press('Control+3')
    await page.getByTestId('publish-app').waitFor()
    await page.keyboard.press('Delete')
    await page.keyboard.press('s')
    await page.keyboard.press('Control+1')
    await page.getByTestId('home').waitFor()
    await page.keyboard.press('Delete')
    await page.keyboard.press('Control+2')
    await expect.poll(() => page.getByTestId('studio').isVisible()).toBe(true)
    expect(await layers()).toBe(before)
    expect(await page.getByTestId('part-card').count()).toBe(3)
  })

  it('at the default window size (1440×900) labels appear and still fit', async () => {
    await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 900))
    await page.waitForFunction(() => window.innerWidth >= 1440)
    await expect.poll(() => page.getByTestId('app-header').getByText('Save').isVisible()).toBe(true)
    await audit('studio-1440')
    await page.getByTestId('mode-publish').click()
    await audit('publish-1440')
    await page.getByTestId('mode-home').click()
    await page.waitForTimeout(1000)
    await audit('home-1440')
    await page.getByTestId('home').evaluate((el) => el.scrollTo(0, el.scrollHeight))
    await audit('home-1440-lower')
    await page.getByTestId('mode-studio').click()
  })

  // Common laptops: 1366×768 less a top bar, and 1080p at 150 %. The window's minimum gives way there.
  for (const [width, height] of [
    [1366, 741],
    [1280, 720],
  ] as const)
    it(`on a small laptop screen (${width}×${height}) everything fits and can be reached`, async () => {
      await h.app.evaluate(
        ({ BrowserWindow }, [w, hgt]) => {
          const win = BrowserWindow.getAllWindows()[0]!
          win.setMinimumSize(w, hgt)
          win.setContentSize(w, hgt)
        },
        [width, height] as [number, number],
      )
      await page.waitForFunction(([w, hgt]) => innerWidth === w && innerHeight === hgt, [width, height])
      const name = (screen: string) => `${screen}-${width}x${height}`
      await page.getByTestId('mode-studio').click()
      await audit(name('studio'))
      // The timeline and its parts sit at the bottom: they must be on the screen, with room to see video.
      const at = await page.evaluate(() => {
        const box = (id: string) => document.querySelector(`[data-testid=${id}]`)!.getBoundingClientRect()
        return { card: box('part-card').bottom, stage: box('stage-canvas').height, page: innerHeight }
      })
      expect(at.card).toBeLessThanOrEqual(at.page)
      expect(at.stage).toBeGreaterThan(200)
      await page.keyboard.press('Control+e')
      const start = page.getByTestId('export-start')
      await start.scrollIntoViewIfNeeded()
      expect((await start.boundingBox())!.y + (await start.boundingBox())!.height).toBeLessThanOrEqual(height)
      await audit(name('studio-export'))
      await page.getByRole('button', { name: 'Close export' }).click()
      await page.getByTestId('mode-publish').click()
      for (const screen of ['home', 'queue', 'library', 'calendar', 'analytics', 'settings']) {
        await page.getByTestId(`publish-nav-${screen}`).click()
        await audit(name(`publish-${screen}`))
      }
      // The last entry of the side menu is on the screen.
      const nav = await page.getByTestId('publish-nav-settings').boundingBox()
      expect(nav!.y + nav!.height).toBeLessThanOrEqual(height)
      await page.getByTestId('mode-home').click()
      await page.waitForTimeout(1000)
      await audit(name('home'))
      await h.app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]!
        win.setContentSize(1440, 900)
        win.setMinimumSize(1280, 800)
      })
      await page.waitForFunction(() => innerWidth >= 1440)
    })

  it('About names the developer, with every profile link opening in the browser', async () => {
    await h.app.evaluate(({ shell }) => {
      const g = globalThis as unknown as { opened: string[] }
      g.opened = []
      shell.openExternal = (async (url: string) => {
        g.opened.push(url)
      }) as typeof shell.openExternal
    })
    await page.getByTestId('brand').click()
    const about = page.getByTestId('about-dialog')
    await expect
      .poll(() => about.getByTestId('about-developer').textContent())
      .toContain('Chandra Shekhar Chaudhary')
    expect(await about.locator('[data-testid^=about-link-]').count()).toBe(7)
    await audit('about')
    await about.getByTestId('about-link-linkedin').click()
    await expect
      .poll(() => h.app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened))
      .toEqual(['https://www.linkedin.com/in/chandra-shekhar-chaudhary'])
    await page.keyboard.press('Escape')
  })

  it('Light theme: switches from the header, and the window follows', async () => {
    await page.getByTestId('mode-home').click()
    await page.getByTestId('theme-toggle').click()
    await audit('theme-menu')
    await page.getByTestId('theme-light').click()
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset['theme'])).toBe('light')
    expect(
      await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getBackgroundColor()),
    ).toMatch(/^#F6F6FA$/i)
    await page.waitForTimeout(900) // the reveal and count-ups settle
    await lightAudit('home')
    await page.getByTestId('home').evaluate((el) => el.scrollTo(0, el.scrollHeight))
    await lightAudit('home-lower')
  })

  it('Light theme: Studio', async () => {
    await page.getByTestId('mode-studio').click()
    await lightAudit('studio-editor')
    await page.keyboard.press('Control+e')
    await page.getByTestId('export-drawer').waitFor()
    await lightAudit('studio-export')
    await page.getByRole('button', { name: 'Close export' }).click()
    await page.getByTestId('templates-button').click()
    await lightAudit('studio-templates')
    await page.getByRole('button', { name: 'Close templates' }).click()
  })

  it('Light theme: every Publish screen, panel and dialog', async () => {
    await page.getByTestId('mode-publish').click()
    for (const screen of [
      'home',
      'facebook',
      'instagram',
      'series',
      'queue',
      'library',
      'calendar',
      'jobs',
      'activity',
      'analytics',
      'settings',
    ]) {
      await page.getByTestId(`publish-nav-${screen}`).click()
      await page.waitForTimeout(500)
      await lightAudit(`publish-${screen}`)
    }
    await page.getByTestId('publish-nav-library').click()
    await page.getByTestId('publish-video-row').first().click()
    await page.getByTestId('video-panel').filter({ hasText: 'Facebook' }).waitFor({ timeout: 15_000 })
    await lightAudit('publish-video-panel')
    await page.keyboard.press('Escape')
    await page.getByTestId('publish-nav-queue').click()
    await page.getByTestId('open-publish-plan').click()
    await page.getByTestId('publish-plan').waitFor()
    await page.waitForTimeout(800)
    await lightAudit('publish-plan')
    await page.keyboard.press('Escape')
    await page.getByTestId('brand').click()
    await page.getByTestId('about-dialog').waitFor()
    await page.waitForTimeout(400)
    await lightAudit('about')
    await page.keyboard.press('Escape')
  })

  it('Light theme: Studio home, then back to dark', async () => {
    await page.getByTestId('mode-studio').click()
    await page.getByRole('button', { name: 'New' }).click()
    if (await page.getByTestId('confirm-dialog').count()) await page.getByTestId('confirm-ok').click()
    await page.getByTestId('welcome').waitFor()
    await page.waitForTimeout(600)
    await lightAudit('studio-home')
    await page.getByTestId('theme-toggle').click()
    await page.getByTestId('theme-dark').click()
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset['theme'])).toBe('dark')
    expect(
      await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getBackgroundColor()),
    ).toMatch(/^#0B0D12$/i)
  })

  it('found no layout problems or page errors', () => {
    expect(errors).toEqual([])
    expect(problems).toEqual([])
  })
})
