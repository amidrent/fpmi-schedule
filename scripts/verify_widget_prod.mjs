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
const review = process.argv.includes('--review') && resolve(root, '.sdlc-evidence')
const dark = '?demo=class&palette=graphite&mode=dark'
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
    await Promise.allSettled(document.getAnimations().map(a => a.finished))
    const scope = [...document.querySelectorAll('dialog[open]')].at(-1) || document.body
    const boxes = [document.documentElement, scope, ...scope.querySelectorAll('.sheet, .sheet-body, .shell, .agenda, .day-strip, .settings-controls, .row, .widget, .lesson, .segments')]
    const overflow = Math.max(...boxes.map(el => el.scrollWidth - el.clientWidth))
    const small = [...scope.querySelectorAll('button, a, summary, input')].filter(el => {
      const r = el.getBoundingClientRect()
      return r.width && r.height && (r.width < 43.99 || r.height < 43.99)
    }).map(el => [el.tagName, el.className, el.offsetWidth, el.offsetHeight])
    const font = [...document.fonts].filter(f => f.family === 'Onest' && f.status === 'loaded').length
    const loaded = [400, 500, 600, 700].every(w => document.fonts.check(`${w} 16px Onest`, 'Расписание 12А'))
    const onest = [scope, ...scope.querySelectorAll('button, input, h1, h2')].every(el => getComputedStyle(el).fontFamily.startsWith('Onest'))
    const forbidden = document.body.innerText.match(/[·→]/gu) ?? []
    const bodyNums = getComputedStyle(document.body).fontVariantNumeric
    const badTabular = [...scope.querySelectorAll('h1, h2, .profile-bar, .metric-pill, .dial, .room, .day-strip button, .number-grid button')].filter(el =>
      getComputedStyle(el).fontVariantNumeric.includes('tabular-nums')).map(el => el.className || el.tagName)
    const badTimes = [...scope.querySelectorAll('.times')].filter(el =>
      !getComputedStyle(el).fontVariantNumeric.includes('tabular-nums')).length
    const mapPins = scope.querySelectorAll('.lucide-map-pin').length
    const mainBuildingLabels = [...scope.querySelectorAll('.room small')].filter(el => el.textContent?.trim() === 'ГК').length
    return { overflow, small, font, loaded, onest, forbidden, bodyNums, badTabular, badTimes, mapPins, mainBuildingLabels }
  })
  assert.equal(result.overflow, 0, `${label}: horizontal overflow ${result.overflow}px`)
  assert.deepEqual(result.small, [], `${label}: tap targets below 44px: ${JSON.stringify(result.small)}`)
  assert.ok(result.font >= 2 && result.loaded && result.onest, `${label}: Onest not loaded: ${JSON.stringify(result)}`)
  assert.deepEqual(result.forbidden, [], `${label}: unexpected middot or arrow in visible text`)
  assert.ok(!result.bodyNums.includes('tabular-nums'), `${label}: body should use proportional-nums, got ${result.bodyNums}`)
  assert.deepEqual(result.badTabular, [], `${label}: unexpected tabular-nums on ${JSON.stringify(result.badTabular)}`)
  assert.equal(result.badTimes, 0, `${label}: .times should keep tabular-nums`)
  assert.equal(result.mapPins, 0, `${label}: MapPin icon should not be used`)
  assert.equal(result.mainBuildingLabels, 0, `${label}: main building ГК should be omitted in room labels`)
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
  assert.ok(metrics.scroll >= 1.55 * 844 && metrics.scroll < 2.1 * 844, 'Expected a naturally scrollable layout')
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

export async function auditWidgets(base, { publish, save = true } = {}) {
  const version = await (await fetch(new URL('data/version.json', base))).json()
  const committed = JSON.parse(await readFile(resolve(web, 'public/data/version.json'), 'utf8'))
  assert.equal(version.contentHash, committed.contentHash)
  const schedule = await (await fetch(new URL('data/schedule.json', base))).json()
  assert.equal(schedule.contentHash, version.contentHash)
  assert.equal(schedule.slots.length, version.slotCount)
  assert.ok(version.slotCount >= 900)
  if (save) await mkdir(output, { recursive: true })
  if (review) await mkdir(review, { recursive: true, mode: 0o700 })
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
    const page = await create(390, 844, 2)
    const touch = await page.context().newCDPSession(page)
    async function swipe(target, direction) {
      const box = await target.boundingBox()
      const y = Math.round(box.y + box.height / 2)
      for (let i = 0; i <= 6; i++) {
        const x = 195 + direction * (80 - 32 * i)
        await touch.send('Input.dispatchTouchEvent', {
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
    await go(page, dark)
    await assertTheme(page, 'graphite', 'dark')
    await capture(page, 'graphite-dark')
    await measure(page)
    assert.equal(await page.locator('.primary-widget .dial').innerText(), '50м')
    assert.equal(await page.locator('.lesson[aria-current=time]').count(), 1)
    const tickCounts = await page.locator('.day-strip button').evaluateAll(buttons => buttons.map(b => [b.querySelectorAll('i').length, b.ariaLabel]))
    for (const [count, label] of tickCounts) assert.equal(count, Math.min(6, Number(label.match(/(\d+) пар/u)[1])))
    await click('Настройки'); await capture(page, 'settings-dark'); await measure(page, true)
    await page.locator('.settings-dialog').evaluate(el => el.scrollTo(0, el.scrollHeight))
    assert.equal((await button('Назад').boundingBox()).y, 8)
    await audit('settings-bottom')
    await click('Назад'); await click('Вся неделя'); await capture(page, 'week-dark')
    assert.equal(await page.locator('.week-day').count(), 6)
    await page.locator('.week-day').first().click(); await audit('expanded-week')
    await dialog.locator('.lesson').first().click(); await audit('lesson'); await close()
    await click('Предыдущая неделя'); await click('Следующая неделя'); await close()
    await go(page, '?demo=class&palette=graphite&mode=light')
    await assertTheme(page, 'graphite', 'light'); await capture(page, 'graphite-light')
    assert.equal(await page.locator('.primary-widget circle').last().evaluate(el => getComputedStyle(el).stroke), 'rgb(27, 150, 104)')
    await go(page, '?demo=class&palette=twilight&mode=dark')
    await assertTheme(page, 'twilight', 'dark'); await capture(page, 'twilight-dark')
    const desktop = await create(1280, 860, 1)
    await go(desktop, dark); await capture(desktop, 'desktop-dark'); await desktop.close()

    await go(page, '?demo=class')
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
    await click('Назад'); assert.equal(await page.locator('.profile-bar').innerText(), '1 курс, 12Б')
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
    await swipe(page.locator('.carousel'), 1)
    await page.waitForFunction(() => Math.abs(document.querySelector('.widget:nth-child(2)').getBoundingClientRect().left - 16) < 1)
    await audit('compass'); await page.locator('.widget').nth(1).click(); await audit('windows')
    await page.locator('.window-bells button').first().click(); await audit('window-rooms')
    assert.match(await dialog.innerText(), /Свободные аудитории/); await close()
    await click('На дату'); await page.locator('.window-day').waitFor(); await audit('window-date')
    await click('На неделю'); assert.equal(await page.locator('.window-day').count(), 6)
    const teacher = schedule.facets.teachers[0]
    await click('Добавить'); await dialog.getByRole('searchbox').fill(teacher); await audit('participants')
    await click(teacher); await click('Готово (3)'); await close()
    await page.locator('.availability').click(); await audit('free-now')
    const nowCount = await page.locator('.room-grid span').count()
    assert.equal(Number(await page.locator('.availability .dial').innerText()), nowCount)
    await page.locator('.window-bells button').last().click(); await audit('free-selected'); await close()
    await click('Аудитории'); await close()
    await click('Общие окна'); await click('Регулярно'); await close()

    await click('1 курс, 12А'); await audit('picker'); await click('Преподаватель')
    await dialog.getByRole('searchbox').fill(teacher); await click(teacher)
    await click('Настройки'); await click(/^Сохранённые профили/); await audit('save')
    await click('Сохранить профиль'); await audit('saved')
    await click(`При запуске: ${teacher}`); await click('1 курс, 12А')
    await go(page, '?demo=class'); assert.equal(await page.locator('.profile-bar').innerText(), teacher)
    await click('Настройки'); await click(/^Сохранённые профили/); await click('1 курс, 12А')
    await page.reload(); await click('Настройки'); await click(/^Сохранённые профили/)
    await click(teacher); assert.equal(await page.locator('.profile-bar').innerText(), teacher)
    await click('Настройки'); await click(/^Сохранённые профили/); await click(`Удалить ${teacher}`)
    assert.equal(await button(`Удалить ${teacher}`).count(), 0); await click('1 курс, 12А')
    await click('1 курс, 12А'); await click('2'); await click('Б'); await click('1Б')
    await click('2 курс, 1Б'); await click('1 курс, 12А')
    await click('Поиск'); await audit('search-empty')
    const query = page.getByRole('searchbox')
    await query.fill(teacher); await page.locator('.result').first().waitFor(); await audit('search-teacher')
    await query.fill(schedule.facets.rooms[0]); await page.locator('.result').first().waitFor()
    assert.ok(await dialog.locator('.lucide-door-open').count() >= 1, 'Room search should use DoorOpen icon')
    const shownRooms = await dialog.locator('.row-label').allInnerTexts()
    assert.ok(shownRooms.length >= 1 && shownRooms.every(text => !text.includes('ГК')), `Room labels must omit ГК: ${JSON.stringify(shownRooms)}`)
    await audit('search-room')
    await dialog.locator('.row-label').first().click()
    assert.equal(await page.locator('.profile-bar').innerText(), `Ауд. ${shownRooms[0]}`)
    await click(`Ауд. ${shownRooms[0]}`); await click('1 курс, 12А')
    await click('Поиск')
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
    await page.keyboard.press('Escape'); await page.getByRole('dialog', { name: 'О приложении' }).waitFor({ state: 'hidden' })
    await click(/^Режим времени/); await audit('clock'); await click('Демо: перемена'); await click('Назад')
    assert.equal(await page.locator('.primary-widget.break .dial').innerText(), '10м'); await audit('break')
    await go(page, '?demo=weekend'); await audit('weekend')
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
    await click('Поиск'); await query.fill(teacher); await page.locator('.result').first().waitFor(); await audit('offline-search'); await close()
    console.log('Palettes, system mode, profiles, search, filters, rooms, windows, .ics, diff, Onest precache and offline reload: PASS')
    if (publish) await publish(page)
    const narrow = await create(320, 760, 1)
    await go(narrow, ''); await inspect(narrow, 'real-time 320px')
    await narrow.getByRole('button', { name: 'Настройки' }).click(); await inspect(narrow, 'settings 320px')
    assert.match(await narrow.getByRole('dialog').innerText(), /Реальное/)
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
    await auditWidgets(`http://127.0.0.1:${server.httpServer.address().port}${scope}`)
  } finally { await server.close() }
}
