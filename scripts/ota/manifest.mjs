import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'

export const MAX_ZIP = 10 * 1024 * 1024
export const MAX_JSON = 16 * 1024
export const digest = bytes => createHash('sha256').update(bytes).digest('hex')
export const zipName = version => `bundle-${version}.zip`
const fields = ['bundleVersion', 'minNativeVersion', 'publishedAt', 'schemaVersion', 'sha256', 'sizeBytes', 'url']

export function requireValid(condition, message) {
  if (!condition) throw new Error(message)
}

// Both documents have a closed, flat grammar. Reject nesting and non-integer
// numeric spellings before JSON.parse can round them or discard duplicate keys.
function document(bytes, keys) {
  requireValid(bytes.length <= MAX_JSON, 'JSON byte limit')
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  const token = /[ \t\r\n]*("(?:[^"\\\u0000-\u001f]|\\["\\/bfnrt]|\\u[\da-fA-F]{4})*"|0|[1-9]\d*|[{},:])/y
  function next() {
    const match = token.exec(text)
    requireValid(match, 'Invalid JSON token')
    return match[1]
  }
  const result = {}
  requireValid(next() === '{', 'Expected object')
  for (let i = 0; i < keys.length; i++) {
    if (i) requireValid(next() === ',', 'Missing member')
    const key = JSON.parse(next())
    requireValid(keys.includes(key) && !Object.hasOwn(result, key) && next() === ':', 'Unknown or duplicate key')
    result[key] = JSON.parse(next())
  }
  requireValid(next() === '}' && /^[ \t\r\n]*$/.test(text.slice(token.lastIndex)), 'Trailing JSON')
  return result
}

export function versionCode(name) {
  requireValid(typeof name === 'string' && /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){2}$/.test(name), 'Invalid native version')
  const code = name.split('.').reduce((n, part) => n * 1000 + Number(part), 0)
  requireValid(code > 0, 'Invalid native version')
  return code
}

function allocation({ bundleVersion, minNativeVersion }) {
  const serial = bundleVersion - versionCode(minNativeVersion) * 1000
  requireValid(Number.isSafeInteger(bundleVersion) && serial >= 1 && serial <= 999, 'Invalid OTA serial')
}

export function metadata(bytes) {
  const meta = document(bytes, ['bundleVersion', 'minNativeVersion'])
  allocation(meta)
  return meta
}

export function bundleUrl(endpoint, version) {
  const match = /^https:\/\/([a-z0-9.-]+)(\/[a-zA-Z0-9._~/-]+)$/.exec(endpoint)
  requireValid(match && !endpoint.endsWith('/'), 'Invalid manifest URL')
  const [, host, path] = match
  const labels = host.split('.')
  requireValid(host.length <= 253 && labels.length >= 2 && /^[a-z]{2,63}$/.test(labels.at(-1)) &&
    labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label) && !label.startsWith('xn--')) &&
    path.slice(1).split('/').every(part => part && part !== '.' && part !== '..') && new URL(endpoint).href === endpoint,
  'Invalid manifest origin or path')
  return endpoint.slice(0, endpoint.lastIndexOf('/') + 1) + zipName(version)
}

// RFC 8785 for this schema: sorted ASCII keys, safe integers and ASCII
// strings. No floats, optional fields or non-JSON values reach the serializer.
export function canonical(manifest) {
  return Buffer.from(JSON.stringify(Object.fromEntries(fields.map(key => [key, manifest[key]]))))
}

function validate(m, endpoint) {
  allocation(m)
  requireValid(m.schemaVersion === 1 && Number.isInteger(m.sizeBytes) && m.sizeBytes >= 1 && m.sizeBytes <= MAX_ZIP &&
    typeof m.sha256 === 'string' && /^[0-9a-f]{64}$/.test(m.sha256), 'Invalid manifest')
  requireValid(typeof m.publishedAt === 'string' && /^(?!0000)\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(m.publishedAt) &&
    new Date(m.publishedAt).toISOString() === m.publishedAt.replace('Z', '.000Z'), 'Invalid timestamp')
  requireValid(m.url === bundleUrl(endpoint, m.bundleVersion), 'Unapproved bundle URL')
}

export function signManifest(unsigned, endpoint, pem) {
  const m = document(Buffer.from(JSON.stringify(unsigned)), fields)
  validate(m, endpoint)
  requireValid(typeof pem === 'string' && /^-----BEGIN PRIVATE KEY-----\r?\n[\w+/=\r\n]+-----END PRIVATE KEY-----\s*$/.test(pem),
    'Expected PKCS#8 PEM signing key')
  const key = createPrivateKey(pem)
  requireValid(key.asymmetricKeyType === 'ed25519', 'Expected Ed25519')
  const signature = sign(null, canonical(m), key).toString('base64')
  const bytes = Buffer.from(JSON.stringify({ ...m, signature }))
  requireValid(bytes.length <= MAX_JSON, 'Manifest too large')
  return bytes
}

export function verifyManifest(bytes, endpoint, der) {
  const m = document(bytes, [...fields, 'signature'])
  validate(m, endpoint)
  const signature = Buffer.from(m.signature, 'base64')
  requireValid(signature.length === 64 && signature.toString('base64') === m.signature, 'Invalid signature encoding')
  const key = createPublicKey({ key: der, type: 'spki', format: 'der' })
  requireValid(key.asymmetricKeyType === 'ed25519' && key.export({ type: 'spki', format: 'der' }).equals(der) &&
    verify(null, canonical(m), key, signature), 'Signature verification failed')
  return m
}

export function requireNewer(m, installed, highWaterMark, blacklist = []) {
  const floor = versionCode(installed) * 1000
  requireValid(m.minNativeVersion === installed && m.bundleVersion > Math.max(floor, highWaterMark) &&
    !blacklist.includes(m.bundleVersion), 'Incompatible or replayed bundle')
}
