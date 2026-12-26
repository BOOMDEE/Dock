const MAX_SHARD_BODY_BYTES = 4 * 1024 * 1024
const MAX_SOURCE_BYTES = 500 * 1024 * 1024
const encoder = new TextEncoder()

async function hmacHex(secret, value) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(value)))
  return Array.from(signature, byte => byte.toString(16).padStart(2, '0')).join('')
}

function constantTimeEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string' || left.length !== right.length) return false
  let difference = 0
  for (let index = 0; index < left.length; index += 1) difference |= left.charCodeAt(index) ^ right.charCodeAt(index)
  return difference === 0
}

async function readBoundedBody(request) {
  if (!request.body) return ''
  const reader = request.body.getReader()
  const chunks = []
  let length = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > MAX_SHARD_BODY_BYTES) {
        await reader.cancel().catch(() => {})
        throw new Error('invalid-shard-request')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(bytes)
}

function validPath(path) {
  if (typeof path !== 'string' || !path || path.length > 1024 || path.includes('\\') || /[\u0000-\u001f\u007f]/.test(path)) return false
  const segments = path.split('/')
  return segments.every(segment => segment && segment !== '.' && segment !== '..' && segment.toLowerCase() !== '.password')
}

function validBasePayload(payload) {
  return payload && payload.version === 1 && Number.isSafeInteger(payload.issuedAt)
    && Math.abs(Date.now() - payload.issuedAt) <= 60_000
    && validPath(payload.path)
    && Number.isSafeInteger(payload.sourceSize) && payload.sourceSize > 0 && payload.sourceSize <= MAX_SOURCE_BYTES
    && typeof payload.etag === 'string' && payload.etag.length <= 256 && !payload.etag.startsWith('W/')
}

export async function signShardPayload(payload, secret) {
  if (typeof secret !== 'string' || secret.length < 32) throw new Error('document-parser-unavailable')
  const body = JSON.stringify({ ...payload, version: 1, issuedAt: Date.now() })
  return { body, signature: await hmacHex(secret, body) }
}

export async function verifyShardRequest(request, secret) {
  if (typeof secret !== 'string' || secret.length < 32) return null
  if ((request.headers.get('Content-Type') || '').toLowerCase().split(';', 1)[0].trim() !== 'application/json') return null
  let body
  try {
    body = await readBoundedBody(request)
  } catch {
    return null
  }
  const signature = request.headers.get('X-Dock-Shard-Signature') || ''
  if (!/^[a-f0-9]{64}$/i.test(signature)) return null
  const expected = await hmacHex(secret, body)
  if (!constantTimeEqual(signature.toLowerCase(), expected)) return null
  let payload
  try {
    payload = JSON.parse(body)
  } catch {
    return null
  }
  return validBasePayload(payload) ? payload : null
}
