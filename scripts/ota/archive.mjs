import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join, posix } from 'node:path'
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib'
import { MAX_ZIP, digest, metadata, requireValid } from './manifest.mjs'

const MAX_EXPANDED = 32 * 1024 * 1024
const MAX_FILES = 512
const MODE = 0o100644 * 65536
const shell = /^(?:index\.html|bundle-meta\.json|mark\.svg|icon-(?:192|512)\.png|fonts\/(?:OFL\.txt|onest\.css|onest-[a-z-]+\.woff2)|assets\/[A-Za-z0-9_-]+\.(?:css|js|png|svg|webp|woff2))$/
const worker = /\/(?:sw|registersw|service[-_]?worker|workbox|worker)(?:[-_.]|$)/i

function checkName(name, seen) {
  requireValid(name.length <= 240 && shell.test(name) && !worker.test(name), 'Forbidden asset')
  const key = name.toLowerCase()
  requireValid(!seen.has(key) && seen.size < MAX_FILES, 'Duplicate or too many assets')
  seen.add(key)
}

function checkShell(files) {
  requireValid(files.has('index.html') && files.has('bundle-meta.json'), 'Missing entry or metadata')
  const meta = metadata(files.get('bundle-meta.json'))
  for (const [name, bytes] of files) {
    if (!/\.(?:html|css|js)$/.test(name)) continue
    requireValid(bytes.length <= 4 * 1024 * 1024, 'Text asset byte limit')
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    requireValid(!/serviceWorker|registerSW\.js|sourceMappingURL=|telegram\.org\//.test(text), 'Not a native build')
    const html = name === 'index.html'
    const references = html ? /\b(?:src|href)\s*=\s*["']?([^\s"'<>]+)/gi
      : name.endsWith('.css') ? /(?:url\(\s*|@import\s+)["']?([^"'\s)]+)/gi
      : /["'`](\.?\/[-\w./]+\.(?:js|css|png|svg|webp|woff2)|assets\/[-\w.]+)["'`]/g
    let entry = false
    for (const [, ref] of text.matchAll(references)) {
      if (ref.startsWith('#')) continue
      const path = ref.startsWith('/') ? ref.slice(1) : ref.startsWith('assets/') ? ref : posix.join(posix.dirname(name), ref)
      requireValid(!ref.includes('..') && files.has(path), 'Missing or non-local chunk')
      if (path.endsWith('.js')) entry = true
    }
    requireValid(!html || entry, 'Missing entry script')
  }
  return meta
}

// A single ZIP32 profile shared with Android: DEFLATE, regular 0644, UTF-8,
// DOS epoch, no extra fields, descriptors, directories, comments or ZIP64.
// Central and local records are contiguous and in the same sorted order.
export function pack(directory) {
  const files = new Map(), seen = new Set()
  let expanded = 0
  function visit(name) {
    const path = join(directory, name), stat = lstatSync(path)
    if (stat.isDirectory()) {
      requireValid(['', 'assets', 'fonts'].includes(name), 'Unexpected directory')
      for (const item of readdirSync(path)) visit(name ? `${name}/${item}` : item)
    } else {
      checkName(name, seen)
      requireValid(stat.isFile() && stat.nlink === 1 && !(stat.mode & 0o7111), 'Unexpected file mode')
      expanded += stat.size
      requireValid(stat.size > 0 && expanded <= MAX_EXPANDED, 'Expanded byte limit')
      const bytes = readFileSync(path)
      requireValid(bytes.length === stat.size, 'Asset changed during build')
      files.set(name, bytes)
    }
  }
  visit('')
  const meta = checkShell(files)
  const local = [], central = []
  let offset = 0, directorySize = 0
  for (const name of [...files.keys()].sort()) {
    const bytes = files.get(name), compressed = deflateRawSync(bytes, { level: 9 }), filename = Buffer.from(name)
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(0x800, 6)
    header.writeUInt16LE(8, 8)
    header.writeUInt16LE(33, 12) // 1980-01-01
    header.writeUInt32LE(crc32(bytes), 14)
    header.writeUInt32LE(compressed.length, 18)
    header.writeUInt32LE(bytes.length, 22)
    header.writeUInt16LE(filename.length, 26)
    local.push(header, filename, compressed)
    const record = Buffer.alloc(46)
    record.writeUInt32LE(0x02014b50)
    record.writeUInt16LE(0x314, 4)
    header.copy(record, 6, 4)
    record.writeUInt32LE(MODE, 38)
    record.writeUInt32LE(offset, 42)
    central.push(record, filename)
    offset += header.length + filename.length + compressed.length
    directorySize += record.length + filename.length
    requireValid(offset + directorySize + 22 <= MAX_ZIP, 'Compressed byte limit')
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(files.size, 8)
  end.writeUInt16LE(files.size, 10)
  end.writeUInt32LE(directorySize, 12)
  end.writeUInt32LE(offset, 16)
  return { meta, zip: Buffer.concat([...local, ...central, end]) }
}

export function inspect(zip) {
  const end = zip.length - 22
  const u16 = i => zip.readUInt16LE(i), u32 = i => zip.readUInt32LE(i)
  requireValid(end > 0 && zip.length <= MAX_ZIP && u32(end) === 0x06054b50 && !u32(end + 4) && !u16(end + 20), 'Invalid ZIP')
  const count = u16(end + 10), start = u32(end + 16)
  requireValid(count > 0 && count <= MAX_FILES && count === u16(end + 8) && start + u32(end + 12) === end, 'Invalid directory')
  const files = new Map(), seen = new Set()
  let local = 0, central = start, total = 0
  for (let i = 0; i < count; i++) {
    requireValid(u32(central) === 0x02014b50 && u16(central + 4) === 0x314 && u16(central + 6) === 20 &&
      u16(central + 12) === 0 && u16(central + 14) === 33 &&
      u16(central + 8) === 0x800 && u16(central + 10) === 8 && !u32(central + 30) && !u32(central + 34) &&
      u32(central + 38) === MODE && u32(central + 42) === local, 'Unsupported member or file mode')
    const len = u16(central + 28), packed = u32(central + 20), size = u32(central + 24)
    const name = zip.subarray(central + 46, central + 46 + len).toString('latin1')
    checkName(name, seen)
    const data = local + 30 + len
    requireValid(u32(local) === 0x04034b50 && zip.subarray(local + 4, local + 30).equals(zip.subarray(central + 6, central + 32)) &&
      zip.subarray(local + 30, data).toString('latin1') === name && data + packed <= start, 'Inconsistent header')
    requireValid(size > 0 && size <= MAX_EXPANDED - total, 'Expanded byte limit')
    const { buffer, engine } = inflateRawSync(zip.subarray(data, data + packed), { info: true, maxOutputLength: size })
    requireValid(buffer.length === size && engine.bytesWritten === packed && crc32(buffer) === u32(central + 16), 'Invalid member')
    total += buffer.length
    files.set(name, buffer)
    local = data + packed
    central += 46 + len
  }
  requireValid(local === start && central === end, 'Unexpected trailing bytes')
  return checkShell(files)
}

export function verifyArchive(zip, manifest) {
  requireValid(zip.length === manifest.sizeBytes && digest(zip) === manifest.sha256, 'ZIP size or digest mismatch')
  const meta = inspect(zip)
  requireValid(meta.bundleVersion === manifest.bundleVersion && meta.minNativeVersion === manifest.minNativeVersion,
    'Bundle metadata mismatch')
}
