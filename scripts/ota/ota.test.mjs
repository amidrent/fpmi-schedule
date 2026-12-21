import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, randomBytes, verify } from 'node:crypto'
import { chmodSync, cpSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { inspect, pack, verifyArchive } from './archive.mjs'
import { bundleUrl, canonical, digest, metadata, requireNewer, signManifest, verifyManifest, versionCode } from './manifest.mjs'

const endpoint = 'https://example.org/site/ota/ota-manifest.json'
const meta = { bundleVersion: 1000001, minNativeVersion: '0.1.0' }
const json = obj => Buffer.from(JSON.stringify(obj))
const keys = () => generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'der' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
})
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'fpmi-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const write = (name, data) => writeFileSync(join(root, name), data, { mode: 0o644 })
  mkdirSync(join(root, 'assets'))
  write('index.html', '<script type="module" src="/assets/app.js"></script>')
  write('assets/app.js', 'import("./map.js")')
  write('assets/map.js', 'export {}')
  write('bundle-meta.json', json(meta))
  const { zip } = pack(root)
  const fields = { ...meta, schemaVersion: 1, sha256: digest(zip), sizeBytes: zip.length,
    url: bundleUrl(endpoint, meta.bundleVersion), publishedAt: '2026-09-01T08:00:00Z' }
  return { root, write, fields, zip }
}

test('Node/JVM public vector (only the test process ever holds the ephemeral private key)', t => {
  const { fields, zip, root, write } = fixture(t)
  const path = new URL('./fixtures/interop.json', import.meta.url)
  if (process.env.REGENERATE_OTA_TEST_VECTOR === '1') {
    const { publicKey, privateKey } = keys()
    const manifest = JSON.parse(signManifest(fields, endpoint, privateKey))
    const releases = [1000002, 1000003, 1001001].map(bundleVersion => {
      const minNativeVersion = bundleVersion > 1001000 ? '0.1.1' : '0.1.0'
      write('bundle-meta.json', json({ bundleVersion, minNativeVersion }))
      const { zip } = pack(root)
      const next = { ...fields, bundleVersion, minNativeVersion, url: bundleUrl(endpoint, bundleVersion),
        sha256: digest(zip), sizeBytes: zip.length }
      return { manifest: JSON.parse(signManifest(next, endpoint, privateKey)), zip: zip.toString('base64') }
    })
    writeFileSync(path, JSON.stringify({ endpoint, publicKey: publicKey.toString('base64'), manifest, zip: zip.toString('base64'), releases }, null, 2) + '\n')
  }
  const vector = JSON.parse(readFileSync(path))
  const der = Buffer.from(vector.publicKey, 'base64')
  const signed = verifyManifest(json(vector.manifest), vector.endpoint, der)
  verifyArchive(Buffer.from(vector.zip, 'base64'), signed)
  assert.equal(signed.bundleVersion, meta.bundleVersion)
  for (const entry of vector.releases) verifyArchive(Buffer.from(entry.zip, 'base64'), verifyManifest(json(entry.manifest), endpoint, der))
})

test('isolated CLI signs only a validated ZIP and independently checks the pin and content', t => {
  const { root } = fixture(t)
  const cwd = mkdtempSync(join(tmpdir(), 'fpmi-cli-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const { publicKey, privateKey } = keys()
  const raw = 'android/app/src/main/res/raw'
  for (const dir of ['config', 'web', raw]) mkdirSync(join(cwd, dir), { recursive: true })
  writeFileSync(join(cwd, 'web/package.json'), json({ version: '0.1.0' }))
  writeFileSync(join(cwd, 'config/endpoints.json'), json({ otaManifestUrls: [endpoint] }))
  writeFileSync(join(cwd, raw, 'ota_public_key.der'), publicKey)
  cpSync(process.env.FPMI_TEST_NATIVE_DIST || root, join(cwd, 'web/dist'), { recursive: true })
  function cli(command, key = '') {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('./cli.mjs', import.meta.url)), command, 'pair'], {
      cwd, encoding: 'utf8', env: { FPMI_OTA_SERIAL: '1', OTA_SIGNING_PRIVATE_KEY: key },
    })
    assert.ok(!`${result.stdout}${result.stderr}`.includes('PRIVATE KEY'))
    return result.status
  }
  assert.equal(cli('pack'), 0)
  assert.notEqual(cli('sign'), 0)
  assert.equal(cli('sign', privateKey), 0)
  assert.equal(cli('verify'), 0)
  const zip = join(cwd, 'pair/bundle-1000001.zip')
  if (process.env.FPMI_TEST_VECTOR) {
    writeFileSync(process.env.FPMI_TEST_VECTOR, json({ endpoint, publicKey: publicKey.toString('base64'),
      manifest: JSON.parse(readFileSync(join(cwd, 'pair/ota-manifest.json'))), zip: readFileSync(zip).toString('base64') }))
  }
  writeFileSync(zip, 'damaged')
  assert.notEqual(cli('verify'), 0)
})

test('all seven fields are signed in JCS order, independently of transport order', t => {
  const { fields, zip } = fixture(t)
  const { publicKey, privateKey } = keys()
  const bytes = signManifest(fields, endpoint, privateKey), signed = JSON.parse(bytes)
  const reordered = json(Object.fromEntries(Object.entries(signed).reverse()))
  assert.deepEqual(verifyManifest(reordered, endpoint, publicKey), signed)
  const expected = `{"bundleVersion":1000001,"minNativeVersion":"0.1.0","publishedAt":"2026-09-01T08:00:00Z","schemaVersion":1,"sha256":"${fields.sha256}","sizeBytes":${zip.length},"url":"https://example.org/site/ota/bundle-1000001.zip"}`
  assert.equal(canonical(signed).toString(), expected)
  assert.ok(verify(null, Buffer.from(expected), { key: publicKey, type: 'spki', format: 'der' }, Buffer.from(signed.signature, 'base64')))
  assert.throws(() => verifyManifest(bytes, endpoint, keys().publicKey))
  assert.throws(() => verifyManifest(bytes, endpoint, Buffer.concat([publicKey, Buffer.of(0)])))
  assert.throws(() => signManifest(fields, endpoint, ''))
  const changes = { bundleVersion: 1000002, minNativeVersion: '0.1.1', schemaVersion: 2, publishedAt: '2026-09-01T08:00:01Z',
    sha256: 'f'.repeat(64), sizeBytes: zip.length + 1, url: fields.url + '?x', signature: signed.signature.trimEnd().slice(0, -1), extra: 1 }
  for (const [key, value] of Object.entries(changes)) {
    assert.throws(() => verifyManifest(json({ ...signed, [key]: value }), endpoint, publicKey), key)
    const missing = { ...signed }
    if (key !== 'extra') {
      delete missing[key]
      assert.throws(() => verifyManifest(json(missing), endpoint, publicKey), key)
    }
  }
  for (const invalid of [Buffer.alloc(16385), Buffer.of(0xff), Buffer.concat([Buffer.from('\ufeff'), bytes]),
    Buffer.from(`{"schema\\u0056ersion":1,${bytes.toString().slice(1)}`), Buffer.from(bytes.toString().replace('1000001', '1000001.0')),
    json({ ...signed, signature: signed.signature + '\n' }), json({ ...signed, sha256: [[[]]] })]) {
    assert.throws(() => verifyManifest(invalid, endpoint, publicKey))
  }
  for (const invalid of [{ sizeBytes: 0 }, { sizeBytes: 10485761 }, { publishedAt: '2026-02-29T00:00:00Z' },
    { sha256: 'A'.repeat(64) }, { publishedAt: '2026-09-01T24:00:00Z' }, { url: fields.url.replace('/ota/', '/ota2/') }]) {
    assert.throws(() => signManifest({ ...fields, ...invalid }, endpoint, privateKey))
  }
})

test('strict origins, numeric allocation, native series, high-water and blacklist', () => {
  for (const origin of ['http://example.org', 'https://a@example.org', 'https://example.org:8443', 'https://127.1',
    'https://[::1]', 'https://example.org.', 'https://EXAMPLE.org', 'https://xn--host.org']) {
    assert.throws(() => bundleUrl(origin + '/ota/m.json', 123))
  }
  for (const path of ['../a', './a', '/a', 'a?', 'a#x', 'a%2fb', 'a\\b', 'a/']) {
    assert.throws(() => bundleUrl('https://example.org/ota/' + path, 123))
  }
  for (const name of ['00.0.1', '1.0', '0.0.0', '1.000.0', '1.0.1000', '1.0.0-beta']) assert.throws(() => versionCode(name))
  assert.equal(versionCode('999.999.999'), 999999999)
  assert.equal(metadata(json({ minNativeVersion: '999.999.999', bundleVersion: 999999999999 })).bundleVersion, 999999999999)
  for (const bundleVersion of [0, 999999, 1000000, 1001000, 1001001, 1000001.1, '1000001']) {
    assert.throws(() => metadata(json({ ...meta, bundleVersion })))
  }
  requireNewer(meta, '0.1.0', 1000000)
  assert.throws(() => requireNewer(meta, '0.1.0', 1000001))
  assert.throws(() => requireNewer(meta, '0.1.0', 1000000, [1000001]))
  assert.throws(() => requireNewer(meta, '0.0.9', 0))
  assert.throws(() => requireNewer(meta, '0.1.1', 0))
})

test('deterministic ZIP, digest, metadata and complete shell', t => {
  const { root, fields, zip, write } = fixture(t)
  assert.deepEqual(pack(root).zip, zip)
  verifyArchive(zip, fields)
  assert.throws(() => verifyArchive(zip, { ...fields, bundleVersion: 1000002 }))
  assert.throws(() => verifyArchive(zip, { ...fields, sha256: 'd'.repeat(64) }))
  assert.throws(() => verifyArchive(zip.subarray(1), fields))
  for (const name of ['bundle-meta.json', 'index.html', 'assets/app.js', 'assets/map.js']) {
    const data = readFileSync(join(root, name))
    rmSync(join(root, name))
    assert.throws(() => pack(root))
    write(name, data)
  }
  write('assets/style.css', 'body {background:url("./missing.png")}')
  assert.throws(() => pack(root))
})

test('filesystem exclusions, symlinks, hardlinks, collisions and executable modes', t => {
  const { root, write } = fixture(t)
  for (const name of ['sw.js', 'assets/service-worker.js', 'assets/workbox-123.js', 'assets/registerSW.js', 'bundle.js.map',
    'native-links.json', 'native-endpoints.json', 'assets/mod.so', 'config.xml', 'private.pem', 'assets/APP.js', 'assets/c%2f.js']) {
    write(name, 'x')
    assert.throws(() => pack(root), name)
    rmSync(join(root, name))
  }
  mkdirSync(join(root, 'data'))
  write('data/schedule.json', '{}')
  assert.throws(() => pack(root))
  rmSync(join(root, 'data'), { recursive: true })
  const path = join(root, 'assets/c.js'), app = join(root, 'assets/app.js')
  for (const link of [symlinkSync, linkSync]) {
    link(app, path)
    assert.throws(() => pack(root))
    rmSync(path)
  }
  chmodSync(app, 0o755)
  assert.throws(() => pack(root))
})

test('ZIP reader rejects ambiguous names, modes, CRC, encryption, inconsistent headers and limits', t => {
  const { zip } = fixture(t)
  const c = zip.readUInt32LE(zip.length - 6)
  function bad(edit) {
    const mutated = Buffer.from(zip)
    edit(mutated)
    assert.throws(() => inspect(mutated))
  }
  for (const name of ['../bad/app.js', 'C:/bad/app.js', 'assets\\app.js', 'assets/%2f.js', '/ssets/app.js',
    'assets/\0pp.js', 'assets/MAP.js', 'assets/map.js', 'assets/../x.js']) {
    bad(b => { b.write(name, 30); b.write(name, c + 46) })
  }
  for (const mode of [0o120777, 0o040755, 0o060644, 0o100755]) bad(b => b.writeUInt16LE(mode, c + 40))
  bad(b => { b[6] |= 1; b[c + 8] |= 1 })
  bad(b => { b[14] ^= 1; b[c + 16] ^= 1 })
  bad(b => { b.writeUInt32LE(1, 22); b.writeUInt32LE(1, c + 24) })
  bad(b => { b.writeUInt32LE(33554433, 22); b.writeUInt32LE(33554433, c + 24) })
  bad(b => { b[30] ^= 1 })
  bad(b => { b.writeUInt16LE(513, zip.length - 12) })
  assert.throws(() => inspect(zip.subarray(0, -1)))
})

test('pack limits actual bytes before and after compression and allows exactly 512 files', t => {
  const { root, write } = fixture(t)
  write('assets/big.png', Buffer.alloc(32 * 1024 * 1024))
  assert.throws(() => pack(root), /Expanded/)
  write('assets/big.png', randomBytes(10 * 1024 * 1024))
  assert.throws(() => pack(root), /Compressed/)
  rmSync(join(root, 'assets/big.png'))
  for (let i = 4; i < 512; i++) write(`assets/m${i}.js`, '0')
  assert.deepEqual(inspect(pack(root).zip), meta)
  write('assets/last.js', '0')
  assert.throws(() => pack(root), /too many/)
})
