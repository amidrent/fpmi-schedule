import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const dist = resolve(root, process.env.AUDIT_DIST || 'web/dist')
const mount = JSON.parse(await readFile(resolve(dist, 'manifest.webmanifest'), 'utf8')).scope
const candidate = process.env.AUDIT_CANDIDATE
let stage = 'original'
const output = resolve(root, 'artifacts/screenshots')
const { chromium } = createRequire(resolve(root, 'web/package.json'))('playwright')
const save = !process.argv.includes('--smoke')
const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json' }
const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname
    if (!path.startsWith(mount)) throw Error('Wrong Pages base path')
    const relative = decodeURIComponent(path.slice(mount.length)) || 'index.html'
    const useCandidate = candidate && (stage === 'published' || (stage === 'split' && relative === 'data/version.json'))
      && /^data\/(schedule|diff|version)\.json$/.test(relative)
    const directory = useCandidate ? resolve(candidate) : dist
    const file = resolve(directory, useCandidate ? relative.slice('data/'.length) : relative)
    if (!file.startsWith(directory + sep) || !mime[extname(file)]) throw Error('Not a public asset')
    const bytes = await readFile(file)
    res.writeHead(200, { 'Content-Type': mime[extname(file)], 'Cache-Control': 'no-cache' }).end(bytes)
  } catch { res.writeHead(404).end() }
})
const preview = process.env.PREVIEW_URL
if (!preview) await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const base = preview || `http://127.0.0.1:${server.address().port}${mount}`
const version = await (await fetch(new URL('data/version.json', base))).json()
const committed = JSON.parse(await readFile(resolve(root, 'web/public/data/version.json'), 'utf8'))
assert.equal(version.contentHash, committed.contentHash)
assert.ok(version.slotCount >= 900)
const schedule = await (await fetch(new URL('data/schedule.json', base))).json()
assert.equal(schedule.contentHash, version.contentHash)
assert.equal(schedule.slots.length, version.slotCount)

// Choose an actual teaching day in the last complete week. Prefer the initial profile,
// but do not require any particular assignment, teacher, date, or room to survive a sync.
function teachingExample() {
  const { semesterStart, semesterEnd } = schedule.semesterConfig
  const end = new Date(`${semesterEnd}T00:00:00Z`)
  const monday = end.getTime() - ((end.getUTCDay() + 6) % 7 + 7) * 86400000
  const keys = new Set(schedule.slots.flatMap(slot => slot.groupKeys))
  for (let offset = 0; offset < 6; offset++) {
    const day = new Date(monday + offset * 86400000).toISOString().slice(0, 10)
    const slots = schedule.slots.filter(s => s.weekday === offset + 1 && s.phase === 'every' && !s.explicitDates.length
      && (s.bounds.from ?? semesterStart) <= day && day <= (s.bounds.to ?? semesterEnd)
      && !s.altTime && !s.ambiguities.some(code => code.endsWith('-ambiguous')))
    const choices = slots.flatMap(s => s.groupKeys).filter(key => key.endsWith('-А') && keys.has(key.slice(0, -1) + 'Б'))
    if (choices.length) {
      const [c, g, sg] = (choices.find(key => key === '1-12-А') ?? choices[0]).split('-')
      return { url: new URL(`?${new URLSearchParams({ c, g, sg, day })}`, base), day }
    }
  }
  throw Error('No teaching day with a subgroup and sibling in the last full week')
}
const example = teachingExample()
console.log(`Browser audit: ${version.slotCount} slots, ${version.contentHash}`)
if (save) await mkdir(output, { recursive: true })
const errors = []
let browser
try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  for (const [width, height] of [[390, 844], [1440, 900]]) {
    const context = await browser.newContext({ viewport: { width, height }, isMobile: width < 600, hasTouch: width < 600,
      locale: 'ru-RU', timezoneId: 'Europe/Minsk', deviceScaleFactor: 1 })
    const page = await context.newPage()
    page.setDefaultTimeout(12_000)
    page.on('console', msg => { if (msg.type() === 'error') errors.push(`console: ${msg.text()}`) })
    page.on('pageerror', e => errors.push(`page: ${e.message}`))
    const button = name => page.getByRole('button', { name, exact: true })
    const click = name => button(name).click()
    const dialog = page.getByRole('dialog')
    async function inspect(name) {
      await page.evaluate(async () => { await document.fonts.ready; await Promise.all(document.getAnimations().map(a => a.finished)) })
      const { overflow, undersized } = await page.evaluate(() => {
        const scope = document.querySelector('dialog[open]') || document
        const elements = [document.documentElement, ...scope.querySelectorAll('.sheet-body, .sheet, .agenda')]
        const overflow = Math.max(...elements.map(el => el.scrollWidth - el.clientWidth))
        const undersized = [...scope.querySelectorAll('button, a, input, summary')].filter(el => {
          const { width, height } = el.getBoundingClientRect()
          return width && height && (width < 43.99 || height < 43.99)
        }).map(el => el.outerHTML.slice(0, 120))
        return { overflow, undersized }
      })
      assert.equal(overflow, 0, `${name} horizontal overflow`)
      assert.deepEqual(undersized, [], `${name} undersized tap targets: ${undersized}`)
      if (!name) return
      const path = resolve(output, `${name}.png`)
      const current = await page.screenshot({ path: save ? path : undefined, animations: 'disabled' })
      for (const png of [current, await readFile(path)]) {
        assert.equal(png.readUInt32BE(16), width)
        assert.equal(png.readUInt32BE(20), height)
      }
      console.log(`${name}.png ${width}x${height}: overflow=${overflow}px`)
    }
    await page.goto(example.url.href)
    await page.locator('.lesson').first().waitFor()
    await page.evaluate(async () => { await navigator.serviceWorker.ready })
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
    await inspect(width === 390 ? 'today-paper-390' : 'desktop-paper-1440')
    if (width === 390) {
      for (const [id, label, color] of [['graphite', 'Графит', '#16171A'], ['oled', 'OLED', '#000000'],
        ['indigo', 'Индиго', '#F1F4F9'], ['emerald', 'Изумруд', '#EFF5F1'], ['terracotta', 'Терракота', '#F8F1EA'], ['paper', 'Бумага', '#F7F5F0']]) {
        await click('Оформление'); await click(label); await click('Закрыть')
        assert.equal(await page.locator('html').getAttribute('data-theme'), id)
        assert.equal(await page.locator('meta[name=theme-color]').getAttribute('content'), color)
        if (id === 'oled' || id === 'graphite') await inspect(`today-${id}-390`)
      }
      await click('Фильтры'); await inspect('filters-390'); await click('Закрыть')
      await click('Окна'); await page.locator('.window-bells button').first().waitFor(); await inspect('windows-390')
      await page.locator('.window-bells button').first().click()
      assert.match(await dialog.innerText(), /Свободные аудитории/)
      await inspect(); await click('Закрыть')
      await click('На дату'); await page.locator('input[type=date]').fill(example.day)
      await page.locator('.window-day').waitFor(); await inspect()
      await click('На неделю'); assert.equal(await page.locator('.window-day').count(), 6)
      const teacher = schedule.facets.teachers[0]
      await click('Добавить'); await dialog.getByRole('searchbox').fill(teacher)
      await dialog.getByRole('button', { name: teacher, exact: true }).click()
      await click('Готово · 3'); await click('Сегодня')
      await page.goto(example.url.href)
      await page.locator('.lesson').first().click(); await inspect()
      assert.match(await dialog.innerText(), /Преподаватели/); await click('Закрыть')
      await click('Ещё'); await click('Экспорт в календарь')
      const file = page.waitForEvent('download'); await click('Скачать .ics')
      const download = await file
      assert.match(await readFile(await download.path(), 'utf8'), /BEGIN:VEVENT\r\n/)
      await click('Закрыть'); await click('Ещё'); await click('Изменения и источники')
      assert.equal(await dialog.locator('a').count(), 5); await click('Закрыть')
      const confirmHash = () => page.evaluate(async () => {
        const db = await new Promise(resolve => { const req = indexedDB.open('fpmi-offline-v1'); req.onsuccess = () => resolve(req.result) })
        const snapshot = await new Promise(resolve => {
          const get = db.transaction('confirmed').objectStore('confirmed').get('latest')
          get.onsuccess = () => resolve(get.result)
        })
        db.close()
        return snapshot?.schedule?.contentHash
      })
      assert.equal(await confirmHash(), version.contentHash)
      const cached = await page.evaluate(async () => Promise.all((await caches.keys()).map(async key => {
        const requests = await (await caches.open(key)).keys()
        return { key, data: requests.filter(req => req.url.includes('/data/')).length }
      })))
      assert.ok(cached.some(entry => entry.key === 'fpmi-data-v1' && entry.data >= 3))
      assert.ok(cached.some(entry => entry.key.includes('precache') && !entry.data))
      const subject = await page.locator('.lesson .subject strong').first().innerText()
      await context.setOffline(true)
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.locator('.lesson').first().waitFor(); await page.getByRole('searchbox').fill(subject)
      assert.equal(await page.locator('.lesson .subject strong').first().innerText(), subject)
      console.log('IndexedDB + runtime cache + offline reload/search: PASS')
      if (candidate && !preview) {
        const next = JSON.parse(await readFile(resolve(candidate, 'version.json'), 'utf8'))
        assert.notEqual(next.contentHash, version.contentHash)
        // Two actual publications: first expose only the new marker, then the full pinned edition.
        stage = 'split'
        await context.setOffline(false)
        await page.reload()
        await page.locator('.notice').filter({ hasText: 'Сохранённая версия' }).waitFor()
        assert.equal(await confirmHash(), version.contentHash)
        stage = 'published'
        await page.reload()
        await page.getByText(`Расписание обновилось · Изменения (${next.diffCount})`).waitFor()
        assert.equal(await confirmHash(), next.contentHash)
        stage = 'original'
        console.log('Split publication rejected; complete hash-verified live edition committed: PASS')
      }
    }
    await context.close()
  }
  assert.deepEqual(errors, [])
  console.log('Chromium: 0 console errors, 0 page errors, 0px horizontal overflow')
} finally {
  await browser?.close()
  server.close()
  if (errors.length) console.error(errors)
}
