// Keep the publication gate on the same UI journey as the production widget audit.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { auditWidgets, confirmedHash } from './verify_widget_prod.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const dist = resolve(root, process.env.AUDIT_DIST || 'web/dist')
const mount = JSON.parse(await readFile(resolve(dist, 'manifest.webmanifest'), 'utf8')).scope
const candidate = process.env.AUDIT_CANDIDATE
let stage = 'original'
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

async function publish(page) {
  const previous = await confirmedHash(page)
  const next = JSON.parse(await readFile(resolve(candidate, 'version.json'), 'utf8'))
  assert.notEqual(next.contentHash, previous)
  // A marker from the new publication must not admit data from the old one.
  stage = 'split'
  await page.context().setOffline(false)
  await page.reload()
  await page.locator('.notice').filter({ hasText: 'Сохранённая версия' }).waitFor()
  assert.equal(await confirmedHash(page), previous)
  stage = 'published'
  await page.reload()
  await page.getByText(`Расписание обновилось. Изменения (${next.diffCount})`).waitFor()
  assert.equal(await confirmedHash(page), next.contentHash)
  stage = 'original'
  console.log('Split publication rejected; complete hash-verified live edition committed: PASS')
}

const preview = process.env.PREVIEW_URL
if (!preview) await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
try {
  const base = preview || `http://127.0.0.1:${server.address().port}${mount}`
  await auditWidgets(base, { save: !process.argv.includes('--smoke'), publish: candidate && !preview ? publish : undefined })
} finally {
  if (server.listening) server.close()
}
