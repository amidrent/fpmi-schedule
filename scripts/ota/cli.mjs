// Node 22 only. Signing/verification do not load npm dependencies or web code.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { inspect, pack, verifyArchive } from './archive.mjs'
import { MAX_JSON, MAX_ZIP, bundleUrl, digest, requireNewer, requireValid, verifyManifest, signManifest, versionCode, zipName } from './manifest.mjs'

const [command, dir, keyFile] = process.argv.slice(2)
const manifest = 'ota-manifest.json'
const installed = JSON.parse(readFileSync('web/package.json')).version
const floor = versionCode(installed) * 1000
const [endpoint] = JSON.parse(readFileSync('config/endpoints.json')).otaManifestUrls
const pin = () => readFileSync('android/app/src/main/res/raw/ota_public_key.der')
function read(name, max) {
  const path = join(dir, name), stat = lstatSync(path)
  requireValid(stat.isFile() && stat.size <= max, 'Invalid artifact')
  return readFileSync(path)
}
function put(name, bytes) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, name), bytes, { flag: 'wx' })
}
function verifyPair(reader) {
  const bytes = reader(manifest, MAX_JSON)
  const signed = verifyManifest(bytes, endpoint, pin())
  const name = zipName(signed.bundleVersion), zip = reader(name, MAX_ZIP)
  verifyArchive(zip, signed)
  return { bytes, signed, name, zip }
}

// Do not check out the artifact branch, follow links or run filters. Distinguish
// branch absence from network failures, which must not erase the previous site.
function promoted() {
  const ref = 'refs/heads/ota-public'
  const result = spawnSync('git', ['ls-remote', '--exit-code', '--heads', 'origin', ref], { encoding: 'utf8' })
  if (result.status === 2) return
  requireValid(result.status === 0, 'Cannot check OTA publication')
  const sha = result.stdout.split('\t')[0]
  requireValid(/^[a-f0-9]{40}$/.test(sha), 'Invalid publication ref')
  const git = (...args) => execFileSync('git', args, { maxBuffer: MAX_ZIP })
  git('fetch', '--no-tags', '--depth=1', 'origin', sha)
  return verifyPair((name, max) => {
    const blob = `${sha}:${name}`
    requireValid(git('ls-tree', sha, '--', name).toString().startsWith('100644 blob ') &&
      Number(git('cat-file', '-s', blob)) <= max, 'Invalid public artifact')
    return git('cat-file', 'blob', blob)
  })
}

function candidate() {
  const serial = process.env.FPMI_OTA_SERIAL
  requireValid(/^[1-9]\d{0,2}$/.test(serial), 'Invalid serial')
  return floor + Number(serial)
}

function run() {
  if (command === 'pack') {
    const { zip, meta } = pack('web/dist')
    requireValid(meta.bundleVersion === candidate() && inspect(zip).bundleVersion === candidate(), 'Wrong build')
    put(zipName(meta.bundleVersion), zip)
    console.log(`Unsigned bundle ${meta.bundleVersion}: ${zip.length} bytes, SHA-256 ${digest(zip)}`)
  } else if (command === 'public') {
    requireValid(!existsSync(dir), 'Unexpected OTA files in web build')
    const pair = promoted()
    if (!pair) return console.log('No ota-public branch; OTA disabled')
    put(pair.name, pair.zip)
    put(manifest, pair.bytes)
    console.log(`Included verified bundle ${pair.signed.bundleVersion}`)
  } else if (command === 'preflight' || command === 'sign') {
    const version = candidate(), zip = read(zipName(version), MAX_ZIP), meta = inspect(zip)
    requireValid(meta.bundleVersion === version, 'Wrong candidate')
    const unsigned = { ...meta, schemaVersion: 1, publishedAt: new Date().toISOString().slice(0, 19) + 'Z',
      sha256: digest(zip), sizeBytes: zip.length, url: bundleUrl(endpoint, version) }
    if (command === 'preflight') {
      requireValid(pin().length === 44, 'Missing pinned key')
      requireNewer(unsigned, installed, promoted()?.signed.bundleVersion ?? floor)
    } else {
      const pem = keyFile ? readFileSync(keyFile, 'utf8') : process.env.OTA_SIGNING_PRIVATE_KEY
      put(manifest, signManifest(unsigned, endpoint, pem))
    }
  } else if (command === 'verify') {
    const { signed } = verifyPair(read)
    requireValid(signed.bundleVersion === candidate(), 'Wrong signed version')
    console.log(`Verified signature, digest and assets: ${signed.bundleVersion}`)
  } else throw new Error('Expected pack, preflight, sign, verify or public and an artifact directory')
}

try { run() } catch (error) {
  // Never print a signing input, even in an OpenSSL or filesystem exception.
  console.error(command === 'sign' ? 'OTA signing failed' : error.message)
  process.exitCode = 1
}
