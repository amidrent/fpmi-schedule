import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { preview } from '../web/node_modules/vite/dist/node/index.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const web = resolve(root, 'web')
const { chromium } = createRequire(resolve(web, 'package.json'))('playwright')
const output = resolve(root, 'artifacts/widget-screenshots')
const evidence = resolve(root, '.sdlc-evidence')
const review = process.argv.includes('--review') && evidence
const mapReview = resolve(root, '.sdlc-review')
const demo = '?demo=class&c=1&g=12&sg=А'
const dark = `${demo}&palette=graphite&mode=dark`
const palettes = [
  ['graphite', 'Графит', '#0E0E0E', '#EFEFF2', '#161618', '#FFFFFF'],
  ['onyx', 'Оникс', '#000000', '#FFFFFF', '#111113', '#F5F5F7'],
  ['stone', 'Камень', '#17191D', '#E6E8EC', '#21242A', '#F7F8FA'],
  ['twilight', 'Сумерки', '#202D5E', '#E8EDF7', '#37416E', '#F7F9FE'],
]

async function browserPath() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH
  if (existsSync(chromium.executablePath())) return undefined
  // Shared Linux workers can have a different local Playwright browser revision.
  const cache = resolve(dirname(chromium.executablePath()), '../..')
  const paths = await readdir(cache).catch(() => [])
  return paths.filter(p => /^chromium_headless_shell-\d+$/.test(p)).sort().reverse()
    .map(p => resolve(cache, p, 'chrome-headless-shell-linux64/chrome-headless-shell')).find(p => existsSync(p))
}

async function inspect(page, label) {
  const result = await page.evaluate(async () => {
    await document.fonts.ready
    const finite = document.getAnimations().filter(a => Number.isFinite(a.effect.getComputedTiming().endTime))
    await Promise.allSettled(finite.map(a => a.finished))
    const scope = [...document.querySelectorAll('dialog[open]')].at(-1) || document.body
    const boxes = [document.documentElement, scope, ...scope.querySelectorAll('.sheet, .sheet-body, .shell, .agenda, .day-strip, .settings-controls, .row, .widget, .lesson, .segments, .calendar, .month-grid, .preview, .room-grid, .session-levels button, .session-window, .session-schedules, .session-credits, .tour-card, .tour-card header, .tour-card footer')]
    const nativeDate = document.querySelectorAll('input[type=date]').length
    const overflow = Math.max(...boxes.map(el => el.scrollWidth - el.clientWidth))
    const small = [...scope.querySelectorAll('button, a, summary, input, [role=button]')].filter(el => {
      const r = el.getBoundingClientRect()
      return r.width && r.height && (r.width < 43.99 || r.height < 43.99)
    }).map(el => [el.tagName, el.className, el.offsetWidth, el.offsetHeight])
    const font = [...document.fonts].filter(f => f.family === 'Onest' && f.status === 'loaded').length
    const loaded = [400, 500, 600, 700].every(w => document.fonts.check(`${w} 16px Onest`, 'Расписание 12А'))
    const onest = [scope, ...scope.querySelectorAll('button, input, h1, h2')].every(el => getComputedStyle(el).fontFamily.startsWith('Onest'))
    const forbidden = document.body.innerText.match(/[·→]/gu) ?? []
    const bodyNums = getComputedStyle(document.body).fontVariantNumeric
    const badTabular = [...scope.querySelectorAll('h1, h2, .search-trigger, .metric-pill, .dial, .room, button, .calendar, .month-grid span, .session-window *, .session-schedules a, .session-credits :not(.times), .tour-card *')].filter(el =>
      getComputedStyle(el).fontVariantNumeric !== 'proportional-nums').map(el => el.className || el.tagName)
    const badTimes = [...scope.querySelectorAll('.times')].filter(el =>
      getComputedStyle(el).fontVariantNumeric !== 'proportional-nums').length
    const mapPins = scope.querySelectorAll('.lucide-map-pin').length
    const mainBuildingLabels = [...scope.querySelectorAll('.room small')].filter(el => el.textContent?.trim() === 'ГК').length
    const badMapNums = [...scope.querySelectorAll('.campus-map, .campus-map *')].filter(el =>
      !el.closest('.times') && getComputedStyle(el).fontVariantNumeric !== 'proportional-nums').map(el => el.tagName)
    const forbiddenMap = document.body.innerHTML.match(/лифт|data-service="lift"/giu) ?? []
    return { overflow, nativeDate, small, font, loaded, onest, forbidden, bodyNums, badTabular, badTimes, mapPins, mainBuildingLabels, badMapNums, forbiddenMap }
  })
  assert.equal(result.nativeDate, 0, `${label}: native date input`)
  assert.equal(result.overflow, 0, `${label}: horizontal overflow ${result.overflow}px`)
  assert.deepEqual(result.small, [], `${label}: tap targets below 44px: ${JSON.stringify(result.small)}`)
  assert.ok(result.font >= 2 && result.loaded && result.onest, `${label}: Onest not loaded: ${JSON.stringify(result)}`)
  assert.deepEqual(result.forbidden, [], `${label}: unexpected middot or arrow in visible text`)
  assert.ok(!result.bodyNums.includes('tabular-nums'), `${label}: body should use proportional-nums, got ${result.bodyNums}`)
  assert.deepEqual(result.badTabular, [], `${label}: expected proportional-nums on ${JSON.stringify(result.badTabular)}`)
  assert.equal(result.badTimes, 0, `${label}: .times should use proportional-nums in Onest`)
  assert.equal(result.mapPins, 0, `${label}: MapPin icon should not be used`)
  assert.deepEqual(result.badMapNums, [], `${label}: map labels must use proportional-nums`)
  assert.deepEqual(result.forbiddenMap, [], `${label}: nonexistent service in DOM`)
  assert.equal(result.mainBuildingLabels, 0, `${label}: main building ГК should be omitted in room labels`)
}

async function checkOrnaments(page) {
  const ornaments = page.locator('.widget > .card-ornament')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const motion = await ornaments.evaluateAll(svgs => svgs.map(svg => {
    const animations = svg.getAnimations({ subtree: true })
    const assembly = animations.filter(a => a.animationName === 'orn-trace' || a.animationName === 'orn-pop')
    const infinite = animations.filter(a => a.effect.getComputedTiming().iterations === Infinity)
    return [getComputedStyle(svg).opacity, Math.max(...assembly.map(a => a.effect.getComputedTiming().endTime)), infinite.length]
  }))
  assert.deepEqual(motion, ['0.07', '0.05', '0.07'].map(opacity => [opacity, 2000, 0]))

  const carousel = page.locator('.carousel')
  // Media changes and the initial ResizeObserver delivery can land on different frames.
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.availability .card-ornament')).getPropertyValue('--orn-shift') === '-8px')
  const shifts = await carousel.evaluate(async el => {
    const cards = [...el.querySelectorAll('.widget')]
    const step = cards[0].offsetWidth / 4
    const second = cards[1].offsetLeft - cards[0].offsetLeft
    const samples = []
    // Hold intermediate swipe positions, including a reversal, without native snapping between samples.
    el.style.scrollSnapType = 'none'
    try {
      for (const left of [0, step, 2 * step, 3 * step, 2 * step, second, el.scrollWidth - el.clientWidth]) {
        el.scrollLeft = left
        await new Promise(requestAnimationFrame)
        await new Promise(requestAnimationFrame)
        samples.push(cards.map(card => {
          const style = getComputedStyle(card.querySelector('.orn-parallax'))
          const shift = parseFloat(style.getPropertyValue('--orn-shift'))
          const matrix = new DOMMatrixReadOnly(style.transform)
          if (!matrix.is2D || matrix.a !== 1 || matrix.b !== 0 || matrix.c !== 0 || matrix.d !== 1 ||
            Math.abs(matrix.e - shift) > .001 || matrix.f !== 0) throw new Error(`Unexpected parallax: ${style.transform}`)
          return shift
        }))
      }
    } finally { el.style.removeProperty('scroll-snap-type') }
    return samples
  })
  assert.ok(shifts.flat().every(x => Math.abs(x) <= 8))
  assert.deepEqual(shifts[0], [0, -8, -8])
  assert.deepEqual(shifts.map(([x]) => x), [0, 2, 4, 6, 4, 8, 8])
  assert.equal(shifts.at(-2)[1], 0, 'Second card at its snap point')
  assert.equal(shifts.at(-1)[2], 0, 'Last card at the end of the scroll range')
  // Interrupt assembly. The entire illustration must be visible immediately, not frozen partway.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await carousel.evaluate(async el => {
    el.scrollLeft = 0
    await new Promise(requestAnimationFrame)
    await new Promise(requestAnimationFrame)
  })
  assert.ok(await ornaments.evaluateAll(svgs => svgs.every(svg => !svg.getAnimations({ subtree: true }).length &&
    getComputedStyle(svg).getPropertyValue('--orn-shift') === '0px' &&
    [...svg.querySelectorAll('.orn-line, .orn-node, .orn-parallax')].every(el => {
      const s = getComputedStyle(el)
      return s.opacity === '1' && s.transform === 'none' && parseFloat(s.strokeDashoffset) === 0
    }))))
  console.log('Ornaments: 7/5/7% ink, 2s assembly, no infinite animations, ±8px scroll parallax, reduced motion: PASS')
}

async function assertTheme(page, palette, mode, resolved = mode) {
  const [, , darkGround, lightGround, darkSurface, lightSurface] = palettes.find(row => row[0] === palette)
  const expected = resolved === 'dark' ? [darkGround, darkSurface] : [lightGround, lightSurface]
  const colors = await page.evaluate(() => {
    const html = document.documentElement
    const computed = getComputedStyle(html)
    const rgb = color => '#' + color.match(/\d+/g).map(v => Number(v).toString(16).padStart(2, '0')).join('').toUpperCase()
    const surface = getComputedStyle(document.querySelector('.widget')).backgroundColor
    const matte = [...document.querySelectorAll('.widget')].every(el => {
      const s = getComputedStyle(el)
      return s.backgroundImage === 'none' && s.filter === 'none' && s.backgroundColor === surface
    })
    return [html.dataset.palette, html.dataset.mode, html.dataset.resolved, document.querySelector('meta[name=theme-color]').content,
      rgb(computed.backgroundColor), rgb(surface), matte]
  })
  assert.deepEqual(colors, [palette, mode, resolved, expected[0], ...expected, true])
}

async function measure(page, settings = false) {
  const metrics = await page.evaluate(settings => {
    const el = selector => document.querySelector(selector)
    const height = selector => el(selector).offsetHeight
    const size = selector => parseFloat(getComputedStyle(el(selector)).fontSize)
    const scroll = settings ? height('.settings') : height('.shell')
    if (settings) {
      const controls = [...document.querySelectorAll('.settings-controls .segments')]
      return { scroll, track: height('.segments'), pitch: controls[1].offsetTop - controls[0].offsetTop,
        row: height('.tools .row'), well: height('.tools .icon-well'), label: size('.tools .row') }
    }
    const widget = el('.widget'), dial = el('.widget .dial')
    const ring = getComputedStyle(dial.querySelector('circle:last-child'))
    return { scroll, width: widget.offsetWidth, widget: widget.offsetHeight, min: parseFloat(getComputedStyle(widget).minHeight), radius: getComputedStyle(widget).borderRadius,
      padding: getComputedStyle(widget).padding, dial: dial.offsetWidth, stroke: ring.stroke, filter: ring.filter,
      title: size('.widget-copy strong'), time: size('.dial'), subtitle: size('.widget-subtitle'),
      ticks: el('.compass').querySelectorAll('line').length, peek: innerWidth - el('.widget:nth-child(2)').getBoundingClientRect().left,
      lesson: height('.lesson'), band: height('.break-band'), cta: height('.week-action'), tiles: height('.actions button'),
      fold: el('.actions').getBoundingClientRect().top, total: el('.day-strip').children.length }
  }, settings)
  console.log(`${settings ? 'Settings' : 'Dashboard'}: ${JSON.stringify(metrics)}`)
  assert.ok(metrics.scroll >= 1.45 * 844 && metrics.scroll < 2.1 * 844, 'Expected a naturally scrollable layout')
  if (!settings) {
    assert.equal(await page.locator('.shell > footer').count(), 0, 'Main dashboard should not render a footer')
    assert.doesNotMatch(await page.locator('.shell').innerText(), /Офлайн готов|Обновлено \d/u)
  }
  if (settings) {
    assert.equal(metrics.track, 48); assert.equal(metrics.pitch, 118)
    assert.ok(metrics.row >= 70 && metrics.row <= 74); assert.equal(metrics.well, 46); assert.equal(metrics.label, 16.5)
  } else {
    assert.equal(metrics.width, 304); assert.ok(metrics.min >= 224 && metrics.min <= 236 && metrics.widget >= metrics.min)
    assert.equal(metrics.radius, '32px')
    assert.equal(metrics.padding, '22px'); assert.equal(metrics.dial, 68); assert.equal(metrics.time, 22)
    assert.equal(metrics.stroke, 'rgb(76, 185, 143)'); assert.equal(metrics.filter, 'none')
    assert.ok(metrics.title >= 20 && metrics.title <= 21); assert.equal(metrics.subtitle, 15)
    assert.equal(metrics.ticks, 24); assert.ok(metrics.peek >= 48); assert.equal(metrics.total, 6)
    assert.ok(metrics.lesson >= 74); assert.equal(metrics.band, 38); assert.equal(metrics.cta, 52)
    assert.equal(metrics.tiles, 104); assert.ok(metrics.fold > 844)
  }
}

export async function confirmedHash(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('fpmi-offline-v1')
      req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error)
    })
    try {
      return await new Promise((resolve, reject) => {
        const req = db.transaction('confirmed').objectStore('confirmed').get('latest')
        req.onsuccess = () => resolve(req.result?.schedule?.contentHash); req.onerror = () => reject(req.error)
      })
    } finally { db.close() }
  })
}

// Expand only the viewport, not the content or CSS, to include the whole scrollable sheet in review PNGs.
async function fullSheetShot(page, name) {
  await inspect(page, name)
  if (!review) return
  const viewport = page.viewportSize()
  const sheet = page.locator('dialog[open] .sheet').last()
  const height = await sheet.evaluate(el => {
    const body = el.querySelector('.sheet-body')
    return el.offsetHeight + body.scrollHeight - body.clientHeight + 50
  })
  async function resize(size) {
    await page.setViewportSize(size)
    // The visualViewport resize event can land after setViewportSize resolves.
    await page.waitForFunction(h => document.documentElement.style.getPropertyValue('--vvh') === `${h}px`, size.height)
  }
  await resize({ width: viewport.width, height })
  // The bounded floor plan grows with the viewport until it reaches its height cap.
  const extra = await sheet.locator('.sheet-body').evaluate(el => el.scrollHeight - el.clientHeight)
  if (extra && await sheet.locator('.cad-board').count()) await resize({ width: viewport.width, height: height + extra })
  assert.equal(await sheet.locator('.sheet-body').evaluate(el => el.scrollHeight - el.clientHeight), 0)
  const png = await sheet.screenshot({ path: resolve(review, `${name}.png`), animations: 'disabled' })
  console.log(`${name}.png ${png.readUInt32BE(16)}x${png.readUInt32BE(20)}: PASS`)
  await resize(viewport)
}

async function framePlan(page) {
  await page.locator('.map-plan').evaluate(plan => {
    const body = plan.closest('.sheet-body')
    body.scrollTop += plan.getBoundingClientRect().top - body.getBoundingClientRect().top
  })
}

async function planShot(page, name) {
  await framePlan(page)
  const fits = await page.locator('.sheet-body').evaluate(body => {
    const frame = body.getBoundingClientRect()
    return ['.map-plan header', '.cad-floors', '.cad-board', '.map-key', '.map-info header'].every(selector => {
      const r = body.querySelector(selector).getBoundingClientRect()
      return r.top >= frame.top - 1 && r.bottom <= frame.bottom + 1
    })
  })
  assert.ok(fits, `${name}: expected plan and room preview in one viewport`)
  const path = resolve(mapReview, `${name}.png`)
  const png = await page.screenshot({ path, animations: 'disabled' })
  console.log(`${path} ${png.readUInt32BE(16)}x${png.readUInt32BE(20)}: PASS`)
}

async function checkPlanControls(page, label, baseline) {
  const state = await page.locator('.cad-board').evaluate(async board => {
    await new Promise(requestAnimationFrame)
    const svg = board.querySelector('.cad-plan'), bar = board.parentElement.querySelector('.cad-floors')
    const zoom = board.querySelector('.cad-zoom'), frame = board.getBoundingClientRect(), clip = svg.getBoundingClientRect()
    const floors = bar.getBoundingClientRect(), tools = zoom.getBoundingClientRect()
    const controls = [bar, zoom, ...bar.querySelectorAll('button'), ...zoom.querySelectorAll('button')].map(el => {
      const r = el.getBoundingClientRect()
      return [r.left - frame.left, r.top - frame.top, r.width, r.height]
    })
    // Off-canvas rooms still have DOMRects. Only the intersection with the SVG viewport is painted.
    const overlap = [...svg.querySelectorAll('.cad-room')].filter(room => {
      const r = room.getBoundingClientRect()
      return [floors, tools].some(c => Math.max(c.left, clip.left, r.left) < Math.min(c.right, clip.right, r.right)
        && Math.max(c.top, clip.top, r.top) < Math.min(c.bottom, clip.bottom, r.bottom))
    }).map(room => room.dataset.room)
    return { controls, overlap, zoomed: board.dataset.zoomed, scale: Number(svg.dataset.zoom), action: getComputedStyle(svg).touchAction,
      clipped: getComputedStyle(svg).overflow === 'hidden', outside: !board.contains(bar) && floors.bottom <= frame.top, pinned: tools.top >= frame.top
        && Math.abs(frame.right - tools.right - 12) <= 1 && Math.abs(frame.bottom - tools.bottom - 12) <= 1 }
  })
  assert.ok(state.outside && state.pinned && state.clipped, `${label}: misplaced controls or unbounded SVG`)
  assert.deepEqual(state.overlap, [], `${label}: controls over rooms`)
  assert.equal(state.action, state.scale === 1 ? 'pan-y' : 'none', label)
  assert.equal(state.zoomed, String(state.scale > 1), label)
  assert.equal(state.controls.length, 10)
  if (baseline) assert.ok(state.controls.flat().every((v, i) => Math.abs(v - baseline[i]) <= 1), `${label}: controls moved`)
  return state.controls.flat()
}

async function checkPlanGestures(page, save) {
  const canvas = page.locator('.cad-plan'), drawing = canvas.locator(':scope > g')
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const zoom = async () => Number(await canvas.getAttribute('data-zoom'))
  const scroll = () => page.locator('.sheet-body').evaluate(el => el.scrollTop)
  const scrolled = top => page.waitForFunction(y => document.querySelector('.sheet-body').scrollTop > y, top)
  const transform = () => drawing.evaluate(el => el.getAttribute('transform'))
  await framePlan(page)
  const baseline = await checkPlanControls(page, 'Fit')
  const pinned = label => checkPlanControls(page, label, baseline)
  const box = await canvas.boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2
  const touch = await page.context().newCDPSession(page)
  async function swipe(frames) {
    const start = Date.now() / 1000 - .5
    for (const [i, points] of [...frames, []].entries()) {
      await touch.send('Input.dispatchTouchEvent', { type: i === 0 ? 'touchStart' : points.length ? 'touchMove' : 'touchEnd',
        timestamp: start + (points.length ? i * .06 : .5), touchPoints: points })
    }
  }
  async function drag(dx, dy) {
    const start = dy > 0 ? box.y + 50 : box.y + box.height - 50
    await page.mouse.move(x, start); await page.mouse.down()
    await page.mouse.move(x + dx, start + dy, { steps: 5 }); await page.mouse.up()
    await pinned('Drag')
  }
  const before = await scroll()
  await page.mouse.move(box.x + 8, y); await page.mouse.wheel(0, 45); await scrolled(before)
  assert.equal(await zoom(), 1, 'Scrolling the margin must not zoom')
  await pinned('Margin scroll')
  const afterWheel = await scroll()
  await swipe([0, 20, 45, 70].map(d => [{ x, y: y - d }]))
  await scrolled(afterWheel); assert.equal(await zoom(), 1, 'A single finger must scroll at fit')
  await pinned('Touch scroll'); await framePlan(page)
  await page.mouse.move(x, y); await page.mouse.wheel(0, -120)
  await page.waitForFunction(() => Number(document.querySelector('.cad-plan').dataset.zoom) > 1)
  await pinned('Wheel over wing')
  const start = await transform()
  await drag(30, -45)
  assert.notEqual(await transform(), start, 'Drag should pan the enlarged drawing')
  await click('Весь этаж'); assert.equal(await zoom(), 1)
  await click('Увеличить'); assert.ok(await zoom() > 1); await pinned('Button zoom')
  assert.equal(await drawing.evaluate(el => getComputedStyle(el).transitionDuration), '0s', 'Reduced motion')
  await click('Уменьшить'); assert.equal(await zoom(), 1)
  const top = await scroll()
  await swipe([32, 46, 62].map(d => [{ id: 1, x, y: y - d }, { id: 2, x, y: y + d }]))
  assert.ok(await zoom() > 1.5, 'Pinch should enlarge the drawing')
  assert.equal(await page.evaluate(() => visualViewport.scale), 1)
  await pinned('Pinch')
  const pinched = await transform()
  await swipe([0, 20, 40].map(d => [{ x: x + d, y: y - d }]))
  await pinned('Touch pan'); assert.notEqual(await transform(), pinched)
  assert.equal(await scroll(), top, 'Panning should not scroll the sheet')
  await touch.detach()
  await page.mouse.move(box.x + box.width + 8, y); await page.mouse.wheel(0, 40); await scrolled(top)
  await pinned('Sheet scroll while zoomed'); await framePlan(page)
  await click('Весь этаж'); await pinned('Reset')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  // Changing the media query restarts the sheet entrance animation.
  await inspect(page, 'Plan with motion'); await framePlan(page)
  await click('Увеличить'); await click('Увеличить')
  assert.ok(await zoom() > 1.5)
  assert.equal(await drawing.evaluate(el => getComputedStyle(el).transitionDuration), '0.22s')
  await drawing.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
  await drag(0, 340)
  assert.equal(await drawing.evaluate(el => getComputedStyle(el).transitionDuration), '0s', 'No drag transition')
  async function uncovered(room) {
    const r = await canvas.locator(`[data-room="${room}"] > rect:first-child`).boundingBox()
    assert.ok(r.x >= box.x && r.y >= box.y && r.x + r.width <= box.x + box.width && r.y + r.height <= box.y + box.height,
      `Room ${room} must be fully visible`)
  }
  await uncovered('500'); await uncovered('521')
  if (save) await planShot(page, 'map-fixed-floor5-zoomed')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await click('Увеличить'); await click('Увеличить'); assert.equal(await zoom(), 4)
  await pinned('4x'); await drag(80, 340); await uncovered('500')
  for (let i = 0; i < 5; i++) await drag(0, -360)
  await uncovered('546'); await drag(-130, -20); await uncovered('541')
  await click('Весь этаж'); assert.equal(await zoom(), 1); await pinned('Fit after 4x')
  console.log('Plan: native wheel and touch scroll, pinch, pan, button motion, 1–4x bounds, stationary controls, no overlap: PASS')
}

async function openSearch(page) {
  await page.getByRole('button', { name: 'Поиск по расписанию', exact: true }).click()
  await inspect(page, 'search')
  const input = page.getByRole('searchbox')
  const layout = await input.evaluate(el => {
    const ctx = document.createElement('canvas').getContext('2d')
    const font = getComputedStyle(el, '::placeholder')
    ctx.font = `${font.fontWeight} ${font.fontSize} ${font.fontFamily}`
    const box = el.closest('.sheet').getBoundingClientRect()
    return { focused: document.activeElement === el, placeholder: el.placeholder,
      fits: ctx.measureText(el.placeholder).width <= el.clientWidth, top: box.top, bottom: box.bottom,
      centered: Math.abs(box.left + box.right - innerWidth) < 1 && Math.abs(box.top + box.bottom - innerHeight) < 1 }
  })
  assert.equal(layout.placeholder, 'Поиск по расписанию')
  assert.ok(layout.focused && layout.fits, `Search field: ${JSON.stringify(layout)}`)
  const { width, height } = page.viewportSize()
  if (width < 600) assert.deepEqual([layout.top, layout.bottom], [12, height])
  else assert.ok(layout.centered, 'Desktop search should be centered')
  return input
}

async function checkViewport(page, height, top, keyboard) {
  const result = await page.evaluate(() => {
    const css = getComputedStyle(document.documentElement)
    const rect = selector => document.querySelector(selector).getBoundingClientRect()
    const title = rect('.sheet-head h2'), field = rect('.search input'), body = rect('.sheet-body')
    const sheet = rect('.sheet')
    return { kb: css.getPropertyValue('--kb'), vvh: css.getPropertyValue('--vvh'),
      top: sheet.top, bottom: sheet.bottom,
      visible: title.top >= sheet.top && title.bottom <= field.top && field.bottom <= body.top && body.bottom <= sheet.bottom }
  })
  assert.deepEqual(result, { kb: `${keyboard}px`, vvh: `${height}px`, top: top + 12, bottom: top + height, visible: true })
}

async function checkKeyboard(page, input, schedule) {
  // Emulate a keyboard that shrinks only the visual viewport, not the WebView layout.
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, 'height', { configurable: true, value: 464 })
    visualViewport.dispatchEvent(new Event('resize'))
  })
  const room = schedule.facets.rooms.find(r => !r.startsWith('ГК ') && schedule.slots.filter(s => s.rooms.includes(r)).length === 1)
  await input.fill(room ?? schedule.facets.rooms[0])
  await page.locator('.result').first().waitFor()
  await inspect(page, 'search-keyboard-sim')
  await checkViewport(page, 464, 0, 380)
  const body = page.locator('.sheet-body')
  const row = await page.locator('.result').first().boundingBox()
  const area = await body.boundingBox()
  assert.ok(row.y >= area.y && row.y + row.height <= area.y + area.height, 'First result must fit above the keyboard')
  if (review) await page.screenshot({ path: resolve(review, 'search-keyboard-sim.png'),
    style: 'dialog::backdrop { background: linear-gradient(var(--scrim) 464px, var(--ground) 464px); }' })
  await input.fill('математический анализ')
  assert.ok(await body.evaluate(el => { el.scrollTop = el.scrollHeight; return el.scrollTop > 0 }), 'Results must scroll')
  await checkViewport(page, 464, 0, 380)
  await input.fill('521')
  assert.equal(await body.evaluate(el => el.scrollTop), 0, 'A new query must show its first matches')
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, 'offsetTop', { configurable: true, value: 36 })
    visualViewport.dispatchEvent(new Event('scroll'))
  })
  await checkViewport(page, 464, 36, 344)
  await page.evaluate(() => { delete visualViewport.offsetTop })
  // Partial and full adjustResize, including an out-of-date larger visual viewport.
  for (const height of [640, 464]) {
    await page.setViewportSize({ width: 390, height })
    await page.evaluate(() => window.dispatchEvent(new Event('resize')))
    await checkViewport(page, 464, 0, height - 464)
  }
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, 'height', { configurable: true, value: 844 })
    visualViewport.dispatchEvent(new Event('resize'))
  })
  await checkViewport(page, 464, 0, 0)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => {
    delete visualViewport.height
    visualViewport.dispatchEvent(new Event('resize'))
  })
  await checkViewport(page, 844, 0, 0)
  console.log('Search: pinned input, scrolling and reset, offsetTop, adjustResize, double-inset guard, resize back: PASS')
}

async function homeState(page) {
  return page.evaluate(() => ({
    url: location.href, active: localStorage.getItem('fpmi:active'), home: localStorage.getItem('fpmi:homeKey'),
    profile: document.querySelector('.dashboard').getAttribute('aria-description'), cards: document.querySelector('.dashboard').innerHTML,
  }))
}

async function reviewShot(page, name) {
  await inspect(page, name)
  if (review) await page.screenshot({ path: resolve(review, `${name}.png`), animations: 'disabled' })
}

async function tourClosed(page) {
  await page.locator('.tour-dialog').waitFor({ state: 'detached' })
  assert.equal(await page.locator('dialog[open]').count(), 0)
  assert.equal(await page.evaluate(() => localStorage.getItem('fpmi:tourDone')), 'true')
  assert.equal(await page.locator('.masthead > .icon:focus').count(), 1, 'Restore focus to Settings')
}

const tourTargets = ['.search-trigger', '.carousel', '.dashboard .day-strip', '.actions', '.masthead > .icon']
async function checkTourStep(page, step, label) {
  await inspect(page, label)
  const card = page.locator('.tour-card')
  assert.equal(await card.locator('small').innerText(), `${step} из 5`)
  assert.deepEqual(await card.locator('button').allInnerTexts(), [
    'Пропустить', ...(step > 1 ? ['Назад'] : []), step === 5 ? 'Готово' : 'Далее',
  ])
  const metrics = await card.evaluate((el, selector) => {
    const target = document.querySelector(selector).getBoundingClientRect()
    const spot = document.querySelector('.tour-spot').getBoundingClientRect()
    const tip = el.getBoundingClientRect()
    const { offsetTop, offsetLeft, width, height } = visualViewport
    const visible = r => r.left >= offsetLeft && r.top >= offsetTop && r.right <= offsetLeft + width && r.bottom <= offsetTop + height
    return { visible: visible(tip) && visible(target), clipped: el.scrollHeight - el.clientHeight,
      gap: Math.max(tip.top - target.bottom, target.top - tip.bottom), focused: el.contains(document.activeElement),
      drift: Math.max(...['left', 'top', 'right', 'bottom'].map(edge => Math.abs(target[edge] - spot[edge]))) }
  }, tourTargets[step - 1])
  assert.ok(metrics.visible && !metrics.clipped && metrics.gap > 0 && metrics.focused && metrics.drift < 1,
    `${label}, step ${step}: ${JSON.stringify(metrics)}`)
}

async function checkTourViewport(page) {
  const original = page.viewportSize()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForFunction(() => document.documentElement.style.getPropertyValue('--vvh') === '844px')
  await checkTourStep(page, 3, 'Tour resized')
  await page.evaluate(() => { window.scrollBy(0, 32); return new Promise(requestAnimationFrame) })
  assert.ok(await page.evaluate(() => scrollY > 0))
  await checkTourStep(page, 3, 'Tour scrolled')
  await page.setViewportSize(original)
  await page.waitForFunction(h => document.documentElement.style.getPropertyValue('--vvh') === `${h}px`, original.height)
  await checkTourStep(page, 3, 'Tour restored')
}

async function auditTour(create, go, save) {
  for (const [width, height] of [[390, 844], [320, 568], [1440, 900]]) {
    const page = await create(width, height, width === 390 ? 2 : 1)
    const button = name => page.getByRole('button', { name, exact: typeof name === 'string' })
    const click = name => button(name).click()
    for (const [palette] of palettes) for (const mode of ['dark', 'light']) {
      const label = `Tour ${palette}-${mode} ${width}px`
      const first = palette === 'graphite' && mode === 'dark'
      const animate = first && width === 390
      await page.emulateMedia({ reducedMotion: animate ? 'no-preference' : 'reduce' })
      await go(page, `?demo=class&palette=${palette}&mode=${mode}`)
      await assertTheme(page, palette, mode)
      if (first) {
        await click('А'); await click('12А')
        assert.equal(await page.evaluate(() => localStorage.getItem('fpmi:tourDone')), null)
      } else {
        assert.equal(await page.locator('dialog[open]').count(), 0, 'No automatic replay on reload')
        await click('Настройки'); await click(/^О приложении/); await click('Пройти обучение заново')
      }
      assert.equal(await page.locator('dialog[open]').count(), 1)
      assert.equal(await page.getByRole('dialog', { name: 'Обучение' }).getAttribute('aria-modal'), 'true')
      assert.equal(await page.locator('.tour-spot').evaluate(el => parseFloat(getComputedStyle(el).transitionDuration) > 0), animate)
      const home = await homeState(page)
      for (let step = 1; step <= 5; step++) {
        await checkTourStep(page, step, label)
        const narrowShot = width === 320 && first && step === 3
        const mobileShot = width === 390 && palette === 'graphite' && (first || step === 1)
        if (save && (mobileShot || narrowShot)) {
          const suffix = narrowShot ? '-320' : mode === 'light' ? '-light' : ''
          await page.screenshot({ path: resolve(evidence, `tour-step${step}${suffix}.png`) })
        }
        if (narrowShot) await checkTourViewport(page)
        if (width === 320 && first && step === 4) {
          // A WebView can shrink the visual viewport without changing the layout viewport.
          await page.evaluate(() => {
            Object.defineProperty(visualViewport, 'height', { configurable: true, value: 464 })
            Object.defineProperty(visualViewport, 'offsetTop', { configurable: true, value: 36 })
            visualViewport.dispatchEvent(new Event('resize'))
          })
          await checkTourStep(page, 4, 'Tour above keyboard')
          await page.evaluate(() => {
            delete visualViewport.height; delete visualViewport.offsetTop
            visualViewport.dispatchEvent(new Event('resize'))
          })
          await checkTourStep(page, 4, 'Tour after keyboard')
        }
        if (animate && step === 1) {
          await page.keyboard.press('Tab'); assert.ok(await button('Пропустить').evaluate(el => document.activeElement === el))
          await page.keyboard.press('Shift+Tab'); assert.ok(await button('Далее').evaluate(el => document.activeElement === el))
          await click('Далее'); await click('Назад'); await checkTourStep(page, 1, 'Back to first step')
        }
        await click(step === 5 ? 'Готово' : 'Далее')
      }
      await tourClosed(page)
      assert.deepEqual(await homeState(page), home)
    }
    if (width === 320) {
      await go(page, '?demo=weekend')
      await click('Настройки'); await click(/^О приложении/); await click('Пройти обучение заново')
      await click('Далее'); await checkTourStep(page, 2, 'Tour with a tall weekend card')
      await page.locator('.tour-dialog').evaluate(el => el.requestClose()); await tourClosed(page)
    }
    await page.context().close()
  }
  console.log('Tour: 5 steps x 4 palettes x 2 modes x 3 widths, replay, Back, focus, motion, viewport, 0px clipping/overlap, unchanged home: PASS')
}

async function auditPreview(create, go, schedule) {
  const page = await create(390, 844, 2)
  await page.addInitScript(() => {
    window.Telegram = { WebApp: { BackButton: {
      onClick(fn) { window.telegramBack = fn }, offClick() { delete window.telegramBack }, show() {}, hide() {},
    } } }
  })
  const dialog = page.locator('dialog[open]').last()
  const button = name => page.locator('body, dialog[open]').last().getByRole('button', { name, exact: typeof name === 'string' })
  const click = name => button(name).click()
  const telegramBack = () => page.evaluate(() => window.telegramBack())
  const title = () => dialog.getAttribute('aria-label')
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('fpmi:profiles')))
  await go(page, '?demo=class&palette=graphite&mode=dark')
  await click('А'); await click('12А'); assert.equal(await title(), 'Обучение')
  await telegramBack(); await tourClosed(page)
  await click('Настройки'); await click(/^Сохранённые профили/)
  await click('Сохранить профиль'); await click('При запуске: 1 курс, 12А'); await click('Закрыть'); await click('Назад')
  const home = await homeState(page)
  assert.ok(home.home && home.active && home.profile === '1 курс, 12А')
  const unchanged = async () => assert.deepEqual(await homeState(page), home)
  const query = await openSearch(page)
  await query.fill('521'); await button('521').tap()
  assert.equal(await title(), 'Ауд. 521')
  assert.equal(await button('Сохранить').count(), 1)
  assert.equal(await dialog.locator('.day-strip button').count(), 6)
  await reviewShot(page, 'preview-room-dark'); await unchanged()
  await dialog.locator('.lesson').first().click()
  assert.equal(await dialog.locator('details').count(), 0)
  const teacher = await dialog.locator('.row-label').first().innerText()
  assert.ok(schedule.facets.teachers.includes(teacher))
  await click(teacher); assert.equal(await title(), teacher)
  assert.ok(await dialog.locator('.lesson').count() > 0)
  await reviewShot(page, 'preview-teacher-dark'); await unchanged()
  await click('Перейти к дате'); await telegramBack()
  assert.equal(await title(), teacher)
  assert.ok(await button('Перейти к дате').evaluate(el => document.activeElement === el))
  await telegramBack(); assert.ok(await button('Показать на плане').isVisible())
  const group = await dialog.locator('.lesson-groups button').first().getAttribute('aria-label')
  await click(group); assert.equal(await title(), group); await unchanged()
  await click('Назад'); await dialog.locator('.lesson-groups + .row').click()
  assert.match(await title(), /поток/u); await unchanged(); await click('Назад')
  await click('Найти окно'); await telegramBack(); assert.ok(await button('Найти окно').isVisible())
  await page.keyboard.press('Escape'); await dialog.locator('.preview').waitFor()
  assert.equal(await title(), 'Ауд. 521')
  await dialog.locator('.day-strip button').nth(1).click()
  await click('Предыдущая неделя'); await unchanged()
  await click('Сохранить'); assert.equal(await button('Сохранено').getAttribute('aria-disabled'), 'true')
  assert.deepEqual((await saved()).map(p => p.name), ['Ауд. 521', home.profile]); await unchanged()
  await click('Назад'); assert.equal(await title(), 'Поиск'); assert.equal(await query.inputValue(), '521')
  await click('521'); assert.ok(await button('Сохранено').isVisible()); await telegramBack()
  await click('Закрыть'); await unchanged()
  assert.equal(await page.locator('dialog[open]').count(), 0)
  await reviewShot(page, 'home-unchanged')
  // This lesson used to display two missing-classification warnings.
  await page.locator('.dashboard .lesson').filter({ has: page.locator('.room[aria-label="438"]') }).first().click()
  assert.doesNotMatch(await dialog.innerText(), /Примечания|Тип занятия не указан|Неделя не отмечена/u)
  await fullSheetShot(page, 'lesson-clean-notes')
  await click('438'); assert.equal(await title(), 'Ауд. 438'); await unchanged()
  await telegramBack(); await click('Закрыть')
  await click('Аудитории'); await click('Дата'); await inspect(page, 'calendar for rooms')
  await page.evaluate(() => document.querySelector('.calendar-dialog').requestClose())
  assert.equal(await title(), 'Свободные аудитории')
  await click('521'); assert.equal(await title(), 'Ауд. 521'); await unchanged()
  await click('Назад'); assert.equal(await title(), 'Свободные аудитории'); await click('Закрыть')
  await click('Поиск по расписанию')
  for (const [code, text] of [['dates-ambiguous', 'Даты требуют уточнения'], ['bounds-ambiguous', 'Период занятий требует уточнения'], ['explicit', 'Только:']]) {
    const slots = schedule.slots.filter(s => code === 'explicit' ? s.explicitDates.length : s.ambiguities.includes(code))
    const count = name => schedule.slots.filter(s => s.discipline.includes(name)).length
    const sample = slots.sort((a, b) => count(a.discipline) - count(b.discipline))[0]
    await query.fill(sample.discipline)
    const results = dialog.locator('.result')
    let found = false
    for (let i = 0; i < await results.count(); i++) {
      await results.nth(i).click()
      const notes = dialog.locator('details[open], section[aria-label="Примечания"]')
      if (await notes.count() && (await notes.innerText()).includes(text)) {
        assert.doesNotMatch(await notes.innerText(), /Тип занятия не указан|Неделя не отмечена/)
        if (code === 'explicit') assert.match(await notes.innerText(), /Только: \d+/u)
        else assert.equal(await dialog.locator('details[open]').count(), 1)
        found = true
      }
      await click('Закрыть')
      if (found) break
    }
    assert.ok(found, `Missing visible lesson note: ${code}`)
  }
  await click('Закрыть'); await unchanged()
  await go(page, '?demo=class'); assert.equal(await page.locator('.dashboard').getAttribute('aria-description'), home.profile)
  await click('Настройки'); await click('Сменить'); await click('Ауд. 521')
  assert.deepEqual(JSON.parse((await homeState(page)).active).r, ['ГК 521'], 'An explicit saved profile switch must still persist')
  await page.context().close()
  console.log('Previews: search, room 521, teacher, group, stream, nested lessons, windows, Telegram Back, bookmarks, unchanged home and real notes: PASS')
}

async function checkSession(page, label, screenshotMode) {
  const dialog = page.locator('dialog[open]').last()
  const button = name => dialog.getByRole('button', { name, exact: true })
  await page.getByRole('button', { name: 'Настройки', exact: true }).click()
  await button('Сессия и магистратура').click()
  assert.equal(await dialog.getAttribute('aria-label'), 'Сессия')
  for (const [key, tab, range, credits] of [
    ['bachelor', 'Бакалавриат', '4 — 23 января 2027', 0],
    ['master', 'Магистратура RU', '28 декабря 2026 — 23 января 2027', 9],
    ['master-en', 'Магистратура EN', '4 — 16 января 2027', 0],
  ]) {
    const bachelor = key === 'bachelor'
    if (!bachelor) await button(tab).click()
    assert.equal(await button(tab).getAttribute('aria-pressed'), 'true')
    assert.equal(await dialog.locator('.sheet-body').evaluate(el => el.scrollTop), 0)
    const text = await dialog.textContent()
    assert.ok(text.includes(range) && text.includes('Полное расписание экзаменов ещё не опубликовано'), `${tab}: ${label}`)
    assert.equal(text.includes('Зачёт по физкультуре'), bachelor)
    assert.equal(await dialog.getByRole('listitem').count(), credits)
    const links = await dialog.locator('a').evaluateAll(anchors => anchors.map(a => [a.href, a.target, a.rel]))
    assert.equal(links.length, bachelor ? 2 : 5)
    for (const [url, target, rel] of links) {
      assert.ok(['https://fpmi.bsu.by', 'https://docs.google.com'].includes(new URL(url).origin))
      assert.deepEqual([target, rel], ['_blank', 'noreferrer'])
    }
    const gids = links.map(([url]) => new URL(url).searchParams.get('gid')).filter(Boolean)
    assert.deepEqual(gids, bachelor ? [] : ['1822285538', '1558323765', '291832291'])
    if (screenshotMode) await fullSheetShot(page, `session-${key}-${screenshotMode}`)
    else await inspect(page, `${tab} ${label}`)
    if (credits) assert.ok(await dialog.locator('.sheet-body').evaluate(el => { el.scrollTop = el.scrollHeight; return el.scrollTop > 0 }))
  }
  await button('Закрыть').click()
  assert.equal(await dialog.getAttribute('aria-label'), 'Настройки')
  await button('Назад').click()
}

async function auditSchedules(create, go, schedule) {
  const legacy = await create(390, 844, 1)
  await legacy.addInitScript(() => Object.defineProperty(window, 'visualViewport', { value: undefined }))
  await go(legacy, dark); await openSearch(legacy)
  await legacy.setViewportSize({ width: 390, height: 464 })
  await legacy.evaluate(() => window.dispatchEvent(new Event('resize')))
  await checkViewport(legacy, 464, 0, 0)
  await legacy.context().close()
  console.log('Search: no visualViewport, layout resize: PASS')
  await auditPreview(create, go, schedule)
  for (const width of [390, 320, 1440]) {
    const page = await create(width, width === 320 ? 760 : 844, width === 390 ? 2 : 1)
    const dialog = page.locator('dialog[open]').last()
    const button = name => dialog.getByRole('button', { name, exact: true })
    const click = name => button(name).click()
    const trigger = page.locator('.week-nav .date-picker')
    const calendar = page.locator('.calendar-dialog[open]')
    async function returned() {
      await calendar.waitFor({ state: 'detached' })
      assert.equal(await dialog.getAttribute('aria-label'), 'Вся неделя')
      assert.ok(await trigger.evaluate(el => el === document.activeElement), 'Calendar must restore focus')
    }
    for (const [palette] of palettes) for (const mode of ['dark', 'light']) {
      const label = `${palette}-${mode} ${width}px`
      await go(page, `${demo}&palette=${palette}&mode=${mode}`)
      await assertTheme(page, palette, mode)
      const home = await homeState(page)
      await checkSession(page, label, palette === 'graphite' && width === 390 && mode)
      assert.deepEqual(await homeState(page), home)
      await page.getByRole('button', { name: 'Вся неделя' }).click()
      const day = await trigger.getAttribute('value')
      await trigger.click()
      assert.equal(await calendar.getAttribute('aria-label'), 'Перейти к дате')
      assert.equal(await calendar.getAttribute('aria-modal'), 'true')
      assert.deepEqual(await calendar.locator('.month-grid span').allInnerTexts(), ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'])
      assert.equal(await calendar.locator('.month-grid [aria-current=date][aria-pressed=true]:focus').count(), 1)
      assert.ok(await button('Следующий месяц').isDisabled())
      await page.keyboard.press('ArrowRight'); await page.keyboard.press('Enter'); await returned()
      assert.notEqual(await trigger.getAttribute('value'), day)
      await trigger.click(); await inspect(page, `calendar ${label}`)
      if (palette === 'graphite' && width === 390) {
        await reviewShot(page, `calendar-${mode}`)
        assert.equal(await calendar.locator('h2').innerText(), 'Декабрь 2026')
        assert.equal(await button('22 декабря 2026').getAttribute('aria-pressed'), 'true')
        assert.ok(await button('1 января 2027').isDisabled())
        for (let i = 0; i < 3; i++) await click('Предыдущий месяц')
        assert.ok(await button('Предыдущий месяц').isDisabled())
        assert.ok(await button('31 августа 2026').isDisabled())
        await click('Следующий месяц'); await click('Закрыть'); await returned()
        await trigger.click(); await page.mouse.click(4, 30); await returned()
        await trigger.click(); await click('Сегодня'); await returned()
        assert.equal(await trigger.getAttribute('value'), day)
        await trigger.click()
      }
      await page.keyboard.press('Escape'); await returned(); await click('Закрыть')
      const input = await openSearch(page)
      await input.fill('521'); await click('521'); await inspect(page, `room preview ${label}`)
      assert.deepEqual(await homeState(page), home)
    }
    await page.context().close()
  }
  console.log('Session: 3 levels x 4 palettes x 2 modes x 3 widths, credits, safe sources, scroll reset and unchanged home: PASS')
  console.log('Calendars and previews: 4 palettes x 2 modes x 3 widths, keyboard, focus, backdrop, semester bounds: PASS')
}

async function auditCampus(create, go, schedule, save) {
  if (save) await mkdir(mapReview, { recursive: true, mode: 0o700 })
  const src = resolve(web, 'src')
  for (const file of await readdir(src, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue
    const source = await readFile(resolve(file.parentPath, file.name), 'utf8')
    assert.doesNotMatch(source, /лифт|бронир|бронь|\b(?:booking|lift|elevator|MapPin)\b|showPicker|type\s*=\s*['"]date['"]/iu, file.name)
    if (file.name !== 'tokens.css') assert.doesNotMatch(source, /#[\da-f]{3,8}(?![\w-])/iu, file.name)
  }
  const page = await create(390, 844, 2)
  const dialog = page.locator('dialog[open]').last()
  const button = name => dialog.getByRole('button', { name, exact: typeof name === 'string' })
  const click = name => button(name).click()
  const active = async name => assert.equal(await button(name).getAttribute('aria-pressed'), 'true', name)
  async function tapRoom(number) {
    const room = dialog.locator(`[data-room="${number}"]`)
    await room.scrollIntoViewIfNeeded()
    const top = await dialog.locator('.sheet-body').evaluate(el => el.scrollTop)
    await room.tap()
    assert.equal(await dialog.getAttribute('aria-label'), `Ауд. ${number}`)
    await inspect(page, 'floor room preview')
    await click('Назад'); await checkRoom(number)
    assert.equal(await dialog.locator('.sheet-body').evaluate(el => el.scrollTop), top, 'Back should preserve the plan position')
  }
  async function lessonRoom(number) {
    await checkRoom(number)
    await dialog.locator('.cad-room[aria-pressed=true]:focus').waitFor()
    const body = await dialog.locator('.sheet-body').boundingBox(), plan = await dialog.locator('.map-plan').boundingBox()
    assert.ok(plan.y >= body.y && plan.y + plan.height <= body.y + body.height, 'Lesson must reveal the plan and controls')
  }
  async function checkRoom(number) {
    assert.equal(await dialog.locator('.cad-room[aria-pressed=true]').getAttribute('data-room'), number)
    assert.equal(await dialog.locator('.map-info h2').innerText(), `Аудитория ${number}`)
    assert.match(await dialog.locator('.map-status').first().innerText(), /^(Занята \d{2}:\d{2}–|Свободна (?:до|с) \d{2}:\d{2})/u)
  }
  for (const [palette] of palettes) for (const mode of ['dark', 'light']) {
    const key = `${palette}-${mode}`
    await go(page, `${demo}&palette=${palette}&mode=${mode}`)
    await assertTheme(page, palette, mode)
    await page.getByRole('button', { name: 'Аудитории', exact: true }).click()
    await active('Список')
    assert.equal(await page.evaluate(() => performance.getEntriesByType('resource').some(r => /\/CampusMap-.*\.js$/u.test(r.name))), false)
    await click('План этажа'); await dialog.locator('.cad-plan').waitFor()
    await active('4 этаж'); await click(/^2-я пара,/u); await checkRoom('438')
    await inspect(page, `floor ${key}`)
    assert.doesNotMatch(await dialog.locator('.cad-plan').textContent(), /77,9 м|15,9 м|Над аркой|Лестница/u)
    assert.equal(await dialog.getByRole('img', { name: 'Лестница' }).count(), 1)
    assert.equal(await dialog.locator('.cad-margin').count(), 0)
    if (save && palette === 'graphite') await planShot(page, `map-fixed-floor4-${mode}`)
    if (key === 'twilight-dark') await fullSheetShot(page, 'map-floor4-twilight')
    if (key === 'graphite-dark') {
      assert.match(await dialog.innerText(), /Деканат/u)
      assert.equal(await dialog.locator('.cad-room').count(), 13)
      assert.equal(await dialog.locator('.map-bells button').count(), schedule.bells.length + 1)
      await fullSheetShot(page, 'map-floor4-dark')
      await tapRoom('400а')
      await click('5 этаж'); await active('5 этаж'); await checkRoom('500')
      assert.equal(await dialog.locator('.cad-room').count(), 17)
      await fullSheetShot(page, 'map-floor5-dark')
      await checkPlanGestures(page, save)
      await tapRoom('521а')
      await click('Вт'); await active('Вт'); await click(/^8-я пара,/u); await checkRoom('521а')
      await click(/^Сейчас/u); await active('Пн'); await checkRoom('521а')
      for (const [floor, count] of [[1, 3], [2, 1], [3, 0]]) {
        await click(`${floor} этаж`); await inspect(page, `floor ${floor}`)
        assert.equal(await dialog.locator('.cad-room').count(), count)
      }
      await click('4 этаж'); await checkRoom('400а')
    }
    await click('Кампус'); await dialog.locator('.map-osm').waitFor()
    await inspect(page, `campus ${key}`)
    const text = await dialog.innerText()
    assert.match(text, /© OpenStreetMap contributors/u); assert.doesNotMatch(text, /\d+\s*мин/iu)
    assert.match(text, /50 м/u); assert.match(text, /34 аудитории/u)
    if (palette === 'graphite') await fullSheetShot(page, `map-campus-${mode}`)
    await button(/^ФПМИ \(ГК\)/u).tap(); await active('План этажа'); await dialog.locator('.cad-plan').waitFor()
  }
  await click('Закрыть')
  await page.getByRole('button', { name: 'Поиск по расписанию', exact: true }).click()
  await dialog.getByRole('searchbox').fill('ГК 521а'); await dialog.locator('.result').first().click()
  assert.equal(await button('Показать на плане').locator('.lucide-door-open').count(), 1)
  await click('Показать на плане'); await active('План этажа'); await active('5 этаж'); await lessonRoom('521а')
  assert.match(await dialog.locator('.map-status').first().innerText(), /^Занята /u)
  await inspect(page, 'lesson plan'); await click('Закрыть'); await button('Показать на плане').waitFor()
  await click('Закрыть'); await click('Закрыть')
  await page.locator('.primary-widget').click()
  assert.equal(await button('Показать на плане').count(), 0, 'No plan for a ФМО lesson')
  await click('Закрыть')
  await page.getByRole('button', { name: 'Вся неделя' }).click(); await click('Предыдущая неделя')
  const monday = await dialog.locator('.week-nav .date-picker').getAttribute('value')
  await dialog.locator('.week-day').first().click()
  await dialog.locator('.lesson').filter({ has: page.locator('.room[aria-label="438"]') }).first().click()
  await click('Показать на плане'); await lessonRoom('438'); await active('4 этаж')
  assert.ok(monday)
  assert.equal(await dialog.locator('.map-date .date-picker').getAttribute('value'), monday, 'Keep the date from the opened week')
  await click('Дата на плане'); await inspect(page, 'calendar on plan')
  await page.keyboard.press('Escape'); await active('План этажа')
  assert.ok(await button('Дата на плане').evaluate(el => document.activeElement === el))
  await click('Сб'); await click(/^8-я пара,/u)
  const saturday = await dialog.locator('.map-date .date-picker').getAttribute('value')
  await click('Список')
  assert.ok(saturday && saturday !== monday)
  assert.equal(await dialog.locator('.date-picker').getAttribute('value'), saturday)
  assert.equal(await dialog.locator('.window-bells button').last().getAttribute('aria-pressed'), 'true')
  await page.context().close()
  for (const width of [320, 1440]) {
    const screen = await create(width, 800, 1)
    await go(screen, dark)
    if (width === 320) await screen.context().setOffline(true)
    for (const name of ['Аудитории', 'План этажа', '5 этаж', 'Кампус']) {
      await screen.getByRole('button', { name, exact: true }).click()
      if (name === 'План этажа') await screen.locator('.cad-plan').waitFor()
      if (name === 'Кампус') await screen.locator('.map-osm').waitFor()
      await inspect(screen, `${name} ${width}px`)
      if (name === '5 этаж') {
        for (const height of width === 320 ? [320, 390, 568, 800] : [1440, 800]) {
          await screen.setViewportSize({ width, height })
          await screen.waitForFunction(h => document.documentElement.style.getPropertyValue('--vvh') === `${h}px`, height)
          const label = `Plan ${width}x${height}`
          const board = screen.locator('.cad-board')
          await board.evaluate(el => el.scrollIntoView({ block: 'center' }))
          await checkPlanControls(screen, label)
          const bounds = await board.boundingBox(), body = await screen.locator('.sheet-body').boundingBox()
          assert.ok(bounds.y >= body.y && bounds.y + bounds.height <= body.y + body.height, `${label}: clipped board`)
          if (body.height >= 450) assert.ok(Math.abs(bounds.height - Math.min(580, Math.max(440, .58 * height))) <= 1)
          const missed = await board.locator('.cad-room').evaluateAll(rooms => rooms.filter(room => {
            const r = room.getBoundingClientRect()
            return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.cad-room') !== room
          }).map(room => room.dataset.room))
          assert.deepEqual(missed, [], `${label}: wrong room at tap centre`)
          await inspect(screen, label)
        }
      }
    }
    await screen.context().close()
  }
  console.log('Campus: lazy list, offline plan, all floors, lesson date, pan/zoom, OSM, 8 themes, widths 320/390/1440px: PASS')
}

export async function auditWidgets(base, { publish, save = true } = {}) {
  const version = await (await fetch(new URL('data/version.json', base))).json()
  const committed = JSON.parse(await readFile(resolve(web, 'public/data/version.json'), 'utf8'))
  assert.equal(version.contentHash, committed.contentHash)
  const schedule = await (await fetch(new URL('data/schedule.json', base))).json()
  assert.equal(schedule.contentHash, version.contentHash)
  assert.equal(schedule.slots.length, version.slotCount)
  assert.ok(version.slotCount >= 900)
  if (save) await mkdir(output, { recursive: true })
  if (save || review) await mkdir(evidence, { recursive: true, mode: 0o700 })
  console.log(`${new URL(base).pathname} ${version.slotCount} lessons, ${version.contentHash}`)
  const errors = []
  const browser = await chromium.launch({ executablePath: await browserPath() })
  try {
    async function create(width, height, scale) {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale, locale: 'ru-RU',
        timezoneId: 'Europe/Minsk', isMobile: width < 600, hasTouch: width < 600, colorScheme: 'dark', reducedMotion: 'reduce' })
      page.setDefaultTimeout(8_000)
      page.on('console', msg => { if (msg.type() === 'error') errors.push(`console: ${msg.text()}`) })
      page.on('pageerror', e => errors.push(`page: ${e.message}`))
      return page
    }
    async function go(page, query) {
      await page.goto(new URL(query, base).href)
      await page.locator('.widget').first().waitFor()
      await page.waitForFunction(() => !!navigator.serviceWorker.controller)
      await page.evaluate(() => document.fonts.ready.then(() => true))
    }
    async function capture(page, name) {
      await inspect(page, name)
      const path = resolve(output, `prod-${name}.png`)
      const png = await page.screenshot({ path: save ? path : undefined, animations: 'disabled' })
      const desktop = name === 'desktop-dark'
      const size = [png.readUInt32BE(16), png.readUInt32BE(20)]
      assert.deepEqual(size, desktop ? [1280, 860] : [780, 1688])
      console.log(`prod-${name}.png ${size.join('x')}: PASS`)
      if (review && !name.includes('settings') && !name.includes('week')) {
        await page.screenshot({ path: resolve(review, `${name}-full.png`), fullPage: true })
      }
    }
    await auditTour(create, go, save || review)
    const page = await create(390, 844, 2)
    const touch = await page.context().newCDPSession(page)
    async function swipe(target, direction) {
      const box = await target.boundingBox()
      const y = Math.round(box.y + box.height / 2)
      // Drag past the snap midpoint, then pause before release. CDP delivery speed must not turn a drag into a fling.
      const start = Date.now() / 1000 - .5
      for (let i = 0; i <= 6; i++) {
        const x = 195 + direction * (120 - 48 * i)
        await touch.send('Input.dispatchTouchEvent', {
          timestamp: start + (i === 6 ? .5 : i * .06),
          type: i === 0 ? 'touchStart' : i === 6 ? 'touchEnd' : 'touchMove', touchPoints: i === 6 ? [] : [{ x, y }],
        })
      }
    }
    const top = page.locator('body, dialog[open]').last()
    const button = name => top.getByRole('button', { name, exact: typeof name === 'string' })
    const click = name => button(name).click()
    const close = () => click('Закрыть')
    const dialog = page.getByRole('dialog').last()
    const audit = async label => {
      await inspect(page, label)
      if (review) await page.screenshot({ path: resolve(review, `${label}.png`) })
    }
    // A new browser context with no shared filters, day, active profile or bookmarks.
    await go(page, '')
    assert.equal(await dialog.getAttribute('aria-label'), 'Выберите профиль')
    assert.ok(await button('Студент').evaluate(el => el === document.activeElement), 'First run focuses the role, not dismissal')
    assert.equal(await page.locator('.dashboard').getAttribute('aria-description'), 'Весь факультет')
    assert.doesNotMatch(await dialog.innerText(), /12А/u)
    assert.equal(await dialog.locator('.number-grid [aria-pressed=true], .favorites').count(), 0)
    await audit('first-run')
    await click('Б'); await click('1Б')
    assert.equal(await dialog.getAttribute('aria-label'), 'Обучение')
    await click('Пропустить'); await tourClosed(page)
    assert.equal(await page.locator('.dashboard').getAttribute('aria-description'), '1 курс, 1Б')
    // Reload the bare URL, not the shared URL written by history.replaceState.
    await go(page, '')
    assert.equal(await dialog.count(), 0)
    assert.equal(await page.locator('.dashboard').getAttribute('aria-description'), '1 курс, 1Б')
    console.log('First run: faculty, no preselected group or bookmarks, picker, group persisted on bare reload: PASS')

    await go(page, dark)
    await assertTheme(page, 'graphite', 'dark')
    await capture(page, 'graphite-dark')
    await checkOrnaments(page)
    await measure(page)
    assert.equal(await page.locator('.primary-widget .dial').innerText(), '50м')
    assert.equal(await page.locator('.lesson[aria-current=time]').count(), 1)
    const tickCounts = await page.locator('.day-strip button').evaluateAll(buttons => buttons.map(b => [b.querySelectorAll('i').length, b.ariaLabel]))
    for (const [count, label] of tickCounts) assert.equal(count, Math.min(6, Number(label.match(/(\d+) пар/u)[1])))
    await click('Настройки'); await capture(page, 'settings-dark'); await measure(page, true)
    assert.equal(await button(/^Сохранённые профили/).locator('.row-value').innerText(), 'Нет')
    await click(/^Сохранённые профили/); await click('Сохранить профиль'); await close()
    await page.locator('.settings-dialog').evaluate(el => el.scrollTo(0, el.scrollHeight))
    assert.equal((await button('Назад').boundingBox()).y, 8)
    await audit('settings-bottom')
    await click('Назад'); await click('Вся неделя'); await capture(page, 'week-dark')
    assert.equal(await page.locator('.week-day').count(), 6)
    await page.locator('.week-day').first().click(); await audit('expanded-week')
    await dialog.locator('.lesson').first().click(); await audit('lesson'); await close()
    await click('Предыдущая неделя'); await click('Следующая неделя'); await close()
    await go(page, `${demo}&palette=graphite&mode=light`)
    await assertTheme(page, 'graphite', 'light'); await capture(page, 'graphite-light')
    assert.equal(await page.locator('.primary-widget circle').last().evaluate(el => getComputedStyle(el).stroke), 'rgb(27, 150, 104)')
    await go(page, `${demo}&palette=twilight&mode=dark`)
    await assertTheme(page, 'twilight', 'dark'); await capture(page, 'twilight-dark')
    const desktop = await create(1280, 860, 1)
    await go(desktop, dark); await capture(desktop, 'desktop-dark'); await openSearch(desktop); await desktop.close()

    await go(page, demo)
    await assertTheme(page, 'graphite', 'system', 'dark')
    await page.emulateMedia({ colorScheme: 'light' })
    await page.locator('html[data-resolved=light]').waitFor(); await assertTheme(page, 'graphite', 'system', 'light')
    await click('Настройки')
    for (const [id, label] of palettes) {
      await click(label)
      await click('Тёмная'); await assertTheme(page, id, 'dark'); await inspect(page, `${id}-dark`)
      await click('Светлая'); await assertTheme(page, id, 'light'); await inspect(page, `${id}-light`)
    }
    await click('Камень'); await click('Тёмная'); await click('Компактно')
    await page.reload(); await page.locator('[data-density=compact]').waitFor(); await assertTheme(page, 'stone', 'dark')
    await click('Настройки'); await click('Графит'); await click('Стандарт'); await click('Б'); await click('Чётная')
    await click('Назад'); assert.equal(await page.locator('.dashboard').getAttribute('aria-description'), '1 курс, 12Б')
    assert.equal(new URL(page.url()).searchParams.get('p'), 'even')
    await click('Настройки'); await click('А'); await click('Авто'); await click('Назад')
    await click(/^Ранее сегодня/); await audit('earlier'); await click(/^Ранее сегодня/)
    await page.locator('.primary-widget').click(); await audit('live-details')
    assert.match(await dialog.innerText(), /Преподаватели/); await close()
    await page.locator('.day-strip button').nth(1).click()
    assert.match(await page.locator('.agenda h1').innerText(), /Вторник/)
    await page.locator('.day-strip button').first().click()
    await page.evaluate(() => window.scrollTo(0, 0))
    await swipe(page.locator('.lesson').first(), 1)
    await page.locator('.agenda h1').filter({ hasText: 'Вторник' }).waitFor()
    await swipe(page.locator('.lesson').first(), -1)
    await page.locator('.agenda h1').filter({ hasText: 'Понедельник' }).waitFor()
    assert.equal(await page.locator('dialog[open]').count(), 0, 'A swipe must not activate a lesson')
    const carousel = page.locator('.carousel')
    assert.equal(await carousel.evaluate(el => el.scrollLeft), 0, 'Start swiping from the first widget')
    await swipe(carousel, 1)
    await page.waitForFunction(() => Math.abs(document.querySelector('.widget:nth-child(2)').getBoundingClientRect().left - 16) < 1)
    await audit('compass'); await page.locator('.widget').nth(1).click(); await audit('windows')
    await page.locator('.window-bells button').first().click(); await audit('window-rooms')
    assert.match(await dialog.innerText(), /Свободные аудитории/)
    assert.equal(await button('План этажа').count(), 0, 'Common windows must only show the room list')
    await dialog.locator('.room-grid button').first().click(); await inspect(page, 'common-window preview')
    await click('Назад'); assert.equal(await dialog.getAttribute('aria-label'), 'Свободные аудитории'); await close()
    await click('На дату'); await page.locator('.window-day').waitFor(); await audit('window-date')
    await click('Дата'); await inspect(page, 'calendar for common windows'); await close()
    assert.ok(await button('Дата').evaluate(el => el === document.activeElement))
    await click('На неделю'); assert.equal(await page.locator('.window-day').count(), 6)
    const teacher = schedule.facets.teachers[0]
    await click('Добавить'); await dialog.getByRole('searchbox').fill(teacher); await audit('participants')
    await click(teacher); await click('Готово (3)'); await close()
    await page.locator('.availability').click(); await audit('free-now')
    const nowCount = await page.locator('.room-grid button').count()
    assert.equal(Number(await page.locator('.availability .dial').innerText()), nowCount)
    await page.locator('.window-bells button').last().click(); await audit('free-selected'); await close()
    await click('Аудитории'); await close()
    await click('Общие окна'); await click('Регулярно'); await close()

    await click('Настройки'); await click('Сменить'); await audit('picker'); await click('Преподаватель')
    await dialog.getByRole('searchbox').fill(teacher); await click(teacher)
    await click('Настройки'); await click(/^Сохранённые профили/); await audit('save')
    await click('Сохранить профиль'); await audit('saved')
    await click(`При запуске: ${teacher}`); await click('1 курс, 12А')
    await go(page, '?demo=class'); assert.equal(await page.locator('.dashboard').getAttribute('aria-description'), teacher)
    await click('Настройки'); await click(/^Сохранённые профили/); await click('1 курс, 12А')
    await page.reload(); await click('Настройки'); await click(/^Сохранённые профили/)
    await click(teacher); assert.equal(await page.locator('.dashboard').getAttribute('aria-description'), teacher)
    await click('Настройки'); await click(/^Сохранённые профили/); await click(`Удалить ${teacher}`)
    assert.equal(await button(`Удалить ${teacher}`).count(), 0); await click('1 курс, 12А')
    await click('Настройки'); await click('Сменить'); await click('2'); await click('Б'); await click('1Б')
    await click('Настройки'); await click('Сменить'); await click('1 курс, 12А')
    const query = await openSearch(page)
    await audit('search-top-dark')
    await checkKeyboard(page, query, schedule)
    await query.fill(teacher); await page.locator('.result').first().waitFor(); await audit('search-teacher')
    await query.fill(schedule.facets.rooms[0]); await page.locator('.result').first().waitFor()
    assert.ok(await dialog.locator('.lucide-door-open').count() >= 1, 'Room search should use DoorOpen icon')
    const shownRooms = await dialog.locator('.row-label').allInnerTexts()
    assert.ok(shownRooms.length >= 1 && shownRooms.every(text => !text.includes('ГК')), `Room labels must omit ГК: ${JSON.stringify(shownRooms)}`)
    await audit('search-room')
    const original = await homeState(page)
    await dialog.locator('.row-label').first().click()
    assert.equal(await dialog.getAttribute('aria-label'), `Ауд. ${shownRooms[0]}`)
    assert.deepEqual(await homeState(page), original)
    await click('Назад')
    assert.equal(await query.inputValue(), schedule.facets.rooms[0])
    await query.fill('математический анализ'); await page.locator('.result').first().click(); await audit('search-details'); await close(); await close()
    await click('Фильтры'); await audit('filters'); await click('Лекция'); await click(/^Показать \(/)
    assert.equal(await page.locator('.actions .badge').innerText(), '1')
    assert.equal(await page.locator('.lesson .subject:not(.lecture)').count(), 0)
    await click(/^Фильтры/); await click('Сбросить'); await page.locator('.subject-list .choice').first().click()
    await click(/^Показать \(/); await click('Настройки'); await click(/^Фильтры предметов Скрыто 1/)
    await click('Сбросить'); await click(/^Показать \(/); assert.equal(await page.locator('.badge').count(), 0)
    await click('Настройки'); await click('Экспорт в календарь (.ics)'); await audit('export')
    const file = page.waitForEvent('download'); await click('Скачать .ics')
    const download = await file
    assert.equal(download.suggestedFilename(), 'fpmi.ics')
    assert.match(await readFile(await download.path(), 'utf8'), /BEGIN:VEVENT\r\n/)
    await close(); await click('История изменений'); await click('Весь факультет'); await audit('changes')
    assert.equal(await dialog.locator('a').count(), schedule.books.length + 1)
    await close(); await click(/^О приложении/); await audit('about')
    const appVersion = JSON.parse(await readFile(resolve(web, 'package.json'), 'utf8')).version
    const checkUpdates = button(/^Проверить обновления/)
    assert.equal(await checkUpdates.locator('.row-value').innerText(), `Версия ${appVersion}`)
    await checkUpdates.click()
    await checkUpdates.getByText('Последняя версия', { exact: true }).waitFor()
    await audit('about-checked')
    console.log(`About: version ${appVersion}, manual service worker check: PASS`)
    await page.keyboard.press('Escape'); await page.getByRole('dialog', { name: 'О приложении' }).waitFor({ state: 'hidden' })
    await click(/^Режим времени/); await audit('clock'); await click('Демо: перемена'); await click('Назад')
    assert.equal(await page.locator('.primary-widget.break .dial').innerText(), '10м'); await audit('break')
    await go(page, '?demo=weekend&c=1&g=12&sg=А'); await audit('weekend')
    assert.match(await page.locator('.primary-widget').innerText(), /выходной/)
    await go(page, dark)
    assert.equal(await confirmedHash(page), version.contentHash)
    const cachesByName = await page.evaluate(async () => Promise.all((await caches.keys()).map(async key => ({
      key, paths: (await (await caches.open(key)).keys()).map(req => new URL(req.url).pathname),
    }))))
    const assets = cachesByName.find(c => c.key.includes('precache')).paths
    assert.ok(!assets.some(path => path.includes('/data/')))
    assert.ok(cachesByName.some(c => c.key === 'fpmi-data-v1' && c.paths.length >= 3))
    for (const name of ['onest.css', ...['latin', 'latin-ext', 'cyrillic', 'cyrillic-ext'].map(s => `onest-${s}.woff2`)]) {
      assert.ok(assets.includes(new URL(`fonts/${name}`, base).pathname), `Missing offline asset ${name}`)
    }
    await page.context().setOffline(true)
    await page.reload({ waitUntil: 'domcontentloaded' }); await page.locator('.lesson').first().waitFor(); await audit('offline')
    await click('Поиск по расписанию'); await query.fill(teacher); await page.locator('.result').first().waitFor(); await audit('offline-search'); await close()
    await checkSession(page, 'offline reload')
    console.log('Palettes, system mode, profiles, search, filters, rooms, windows, .ics, diff, Onest precache, offline reload and session: PASS')
    if (publish) await publish(page)
    const narrow = await create(320, 760, 1)
    await go(narrow, ''); await inspect(narrow, 'first run 320px')
    await narrow.getByRole('button', { name: 'Закрыть' }).click()
    await narrow.getByRole('dialog', { name: 'Обучение' }).waitFor()
    await narrow.keyboard.press('Escape'); await tourClosed(narrow)
    assert.equal(await narrow.locator('.dashboard').getAttribute('aria-description'), 'Весь факультет')
    await go(narrow, ''); await inspect(narrow, 'real-time 320px')
    assert.equal(await narrow.getByRole('dialog').count(), 0)
    assert.equal(await narrow.locator('.dashboard').getAttribute('aria-description'), 'Весь факультет')
    await openSearch(narrow); await narrow.keyboard.press('Escape')
    await narrow.getByRole('button', { name: 'Настройки' }).click(); await inspect(narrow, 'settings 320px')
    assert.match(await narrow.getByRole('dialog').innerText(), /Реальное/)
    await auditSchedules(create, go, schedule)
    await auditCampus(create, go, schedule, save || review)
    assert.deepEqual(errors, [])
    console.log('Chromium: 0 console errors, 0 page errors, 0px horizontal overflow, all targets >=44px, no middots or arrows')
  } finally {
    if (errors.length) console.error(errors)
    await browser.close()
  }
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { scope } = JSON.parse(await readFile(resolve(web, 'dist/manifest.webmanifest'), 'utf8'))
  const server = await preview({ root: web, configFile: false, base: scope, preview: { host: '127.0.0.1', port: 0, strictPort: true } })
  try {
    await auditWidgets(`http://127.0.0.1:${server.httpServer.address().port}${scope}`, { save: !process.argv.includes('--no-save') })
  } finally { await server.close() }
}
