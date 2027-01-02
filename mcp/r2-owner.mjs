import {
  emptyFolderManifest,
  FOLDER_MANIFEST_NAME,
  isOwnerOnlyPath,
  mappedChildren,
  MAX_FOLDER_MANIFEST_BYTES,
  parseFolderManifest,
  sourceForVirtualPath,
  virtualPathForSource,
} from './folder-access.mjs'
import {
  MAX_DOCUMENT_FILE_BYTES,
  MAX_DOCUMENT_TEXT_BYTES,
  parsePdfShard,
  parseZipDirectory,
  parseZipEntryTasks,
  selectOfficeEntries,
} from './range-shards.mjs'

const MAX_TEXT_FILE_BYTES = 128 * 1024
const SIGNED_FILE_TTL_SECONDS = 600
const encoder = new TextEncoder()

export function normalizeRootPrefix(value) {
  const raw = String(value || '').replace(/^\/+|\/+$/g, '')
  return raw ? `${raw}/` : ''
}

function keyForObjectPath(path, rootPrefix) {
  const clean = String(path || '').replace(/^\/+|\/+$/g, '')
  return `${rootPrefix}${clean}`
}

function keyForListingPrefix(path, rootPrefix) {
  const clean = String(path || '').replace(/^\/+|\/+$/g, '')
  return clean ? `${rootPrefix}${clean}/` : rootPrefix
}

function keyForManifestSource(sourcePath, manifest, rootPrefix) {
  const clean = String(sourcePath || '').replace(/^\/+|\/+$/g, '')
  const isExternal = manifest.physicalPrefixes.some(prefix => clean === prefix || clean.startsWith(`${prefix}/`))
  return isExternal ? clean : keyForObjectPath(clean, rootPrefix)
}

function keyForResolvedPath(requestPath, storagePath, manifest, rootPrefix) {
  const clean = String(requestPath || '').replace(/^\/+|\/+$/g, '')
  return manifest.virtualToSource.has(clean)
    ? keyForManifestSource(storagePath, manifest, rootPrefix)
    : keyForObjectPath(storagePath, rootPrefix)
}

function toBase64Url(bytes) {
  let binary = ''
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  for (let i = 0; i < arr.length; i += 1) binary += String.fromCharCode(arr[i])
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function fromBase64Url(str) {
  if (typeof str !== 'string' || !/^[A-Za-z0-9\-_]+$/.test(str)) return null
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4)
  try {
    const binary = atob(padded)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
    return bytes
  } catch {
    return null
  }
}

function timingSafeEqualBytes(a, b) {
  if (!a || !b || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i]
  return diff === 0
}

async function hmacSign(secret, data) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(data)))
}

export function getFileTokenSecret(env) {
  return env?.DOCK_SESSION_SECRET || env?.OAUTH_TOKEN_SECRET || env?.SHARD_HMAC_SECRET || ''
}

export async function signFileDownloadToken(path, env, ttlSeconds = SIGNED_FILE_TTL_SECONDS) {
  const secret = getFileTokenSecret(env)
  if (!secret || secret.length < 16) return null
  const now = Math.floor(Date.now() / 1000)
  const payload = {
    p: path,
    role: 'owner',
    iat: now,
    exp: now + ttlSeconds,
  }
  const payloadB64 = toBase64Url(encoder.encode(JSON.stringify(payload)))
  const sigB64 = toBase64Url(await hmacSign(secret, `file:${payloadB64}`))
  return `${payloadB64}.${sigB64}`
}

export async function verifyFileDownloadToken(token, env) {
  const secret = getFileTokenSecret(env)
  if (!secret || secret.length < 16 || typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null
  const actualSig = fromBase64Url(parts[1])
  if (!actualSig) return null
  const expectedSig = await hmacSign(secret, `file:${parts[0]}`)
  if (!timingSafeEqualBytes(actualSig, expectedSig)) return null
  const payloadBytes = fromBase64Url(parts[0])
  if (!payloadBytes) return null
  let parsed
  try {
    parsed = JSON.parse(new TextDecoder().decode(payloadBytes))
  } catch {
    return null
  }
  const now = Math.floor(Date.now() / 1000)
  if (!parsed || parsed.role !== 'owner' || typeof parsed.p !== 'string' || !parsed.p) return null
  if (typeof parsed.exp !== 'number' || parsed.exp <= now) return null
  return { path: parsed.p, role: 'owner', exp: parsed.exp }
}

function isHiddenSystemPath(path) {
  return String(path || '')
    .split('/')
    .some(segment => {
      const lower = segment.toLowerCase()
      return lower === '.password' || lower === FOLDER_MANIFEST_NAME
    })
}

export async function loadR2FolderManifest(bucket, rootPrefix) {
  const obj = await bucket.get(`${rootPrefix}${FOLDER_MANIFEST_NAME}`)
  if (!obj) return emptyFolderManifest()
  if (typeof obj.size === 'number' && obj.size > MAX_FOLDER_MANIFEST_BYTES) {
    throw new Error('Invalid folder.yaml configuration.')
  }
  const text = await obj.text()
  return parseFolderManifest(text)
}

async function resolveR2ObjectKey(bucket, rootPrefix, manifest, path) {
  if (isHiddenSystemPath(path)) return null
  const storagePath = sourceForVirtualPath(manifest, path)
  if (!storagePath) return null
  return keyForResolvedPath(path, storagePath, manifest, rootPrefix)
}

async function listAllR2Objects(bucket, prefix) {
  const objects = []
  let cursor
  do {
    const page = await bucket.list({ prefix, ...(cursor ? { cursor } : {}) })
    if (Array.isArray(page.objects)) objects.push(...page.objects)
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
  return objects
}

function contentTypeForPath(path) {
  const ext = (path.split('.').pop() || '').toLowerCase()
  const types = {
    txt: 'text/plain; charset=utf-8',
    md: 'text/markdown; charset=utf-8',
    html: 'text/html; charset=utf-8',
    json: 'application/json; charset=utf-8',
    pdf: 'application/pdf',
    epub: 'application/epub+zip',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    gif: 'image/gif',
    webp: 'image/webp',
    mp3: 'audio/mpeg',
    mp4: 'video/mp4',
    webm: 'video/webm',
    m4a: 'audio/mp4',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }
  return types[ext] || 'application/octet-stream'
}

function contentDisposition(filename) {
  const safe = filename.replace(/[\u0000-\u001f\u007f]/g, '_').replace(/[\\"\r\n]/g, '_').slice(0, 240) || 'download'
  const encoded = encodeURIComponent(safe).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
  return `attachment; filename*=UTF-8''${encoded}`
}

function parseByteRange(rangeHeader, totalSize) {
  if (!rangeHeader || !rangeHeader.startsWith('bytes=')) return null
  const spec = rangeHeader.slice(6).trim()
  if (spec.includes(',')) return null
  const match = spec.match(/^(\d*)-(\d*)$/)
  if (!match || (match[1] === '' && match[2] === '')) return null
  if (match[1] === '') {
    const suffix = Number(match[2])
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return 'unsatisfiable'
    const start = Math.max(0, totalSize - suffix)
    return { offset: start, length: totalSize - start, start, end: totalSize - 1 }
  }
  const start = Number(match[1])
  const end = match[2] === '' ? totalSize - 1 : Number(match[2])
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= totalSize || end < start) {
    return 'unsatisfiable'
  }
  const clampedEnd = Math.min(end, totalSize - 1)
  return { offset: start, length: clampedEnd - start + 1, start, end: clampedEnd }
}

export async function formatDownloadUrl(path, { isOwner, manifest, env, dockOrigin }) {
  const isProtected = manifest ? isOwnerOnlyPath(manifest, path) : false
  if (isOwner && isProtected) {
    const token = await signFileDownloadToken(path, env)
    if (token) {
      const url = new URL('/mcp/file', dockOrigin)
      url.searchParams.set('token', token)
      return url.toString()
    }
  }
  const url = new URL('/api/raw/', dockOrigin)
  url.searchParams.set('path', `/${path}`)
  url.searchParams.set('download', '1')
  return url.toString()
}

export async function ownerBrowseDirectory({ bucket, rootPrefix, prefix, cursor, env, dockOrigin }) {
  const manifest = await loadR2FolderManifest(bucket, rootPrefix)
  const listingPrefix = keyForListingPrefix(prefix, rootPrefix)
  const page = await bucket.list({
    prefix: listingPrefix,
    delimiter: '/',
    limit: 100,
    ...(cursor ? { cursor } : {}),
  })
  const virtualChildren = mappedChildren(manifest, prefix)
  const folders = new Map()

  for (const fullPrefix of page.delimitedPrefixes ?? []) {
    if (!fullPrefix.startsWith(rootPrefix) || fullPrefix === listingPrefix) continue
    const rel = fullPrefix.slice(rootPrefix.length).replace(/\/+$/, '')
    const name = rel.slice(prefix ? prefix.length + 1 : 0)
    if (name && !isHiddenSystemPath(rel)) {
      folders.set(name, { type: 'folder', name, prefix: rel })
    }
  }
  if (!cursor) {
    for (const name of virtualChildren.folders) {
      const logical = prefix ? `${prefix}/${name}` : name
      if (!isHiddenSystemPath(logical)) {
        folders.set(name, { type: 'folder', name, prefix: logical })
      }
    }
  }

  const files = new Map()
  for (const obj of page.objects ?? []) {
    if (!obj.key || obj.key === listingPrefix || !obj.key.startsWith(rootPrefix)) continue
    const rel = obj.key.slice(rootPrefix.length)
    if (rel === FOLDER_MANIFEST_NAME || manifest.sourceToVirtual.has(rel) || isHiddenSystemPath(rel)) continue
    const name = obj.key.slice(listingPrefix.length)
    if (!name || name.includes('/')) continue
    files.set(name, {
      type: 'file',
      name,
      path: rel,
      size: typeof obj.size === 'number' ? obj.size : null,
      lastModified: obj.uploaded ? new Date(obj.uploaded).toISOString() : null,
      downloadUrl: await formatDownloadUrl(rel, { isOwner: true, manifest, env, dockOrigin }),
      visibility: isOwnerOnlyPath(manifest, rel) ? 'owner' : 'public',
    })
  }
  if (!cursor) {
    for (const entry of virtualChildren.files) {
      if (isHiddenSystemPath(entry.virtualPath)) continue
      const key = keyForManifestSource(entry.fileName, manifest, rootPrefix)
      const head = await bucket.head(key)
      if (!head) continue
      const name = entry.virtualPath.split('/').pop()
      files.set(name, {
        type: 'file',
        name,
        path: entry.virtualPath,
        size: typeof head.size === 'number' ? head.size : null,
        lastModified: head.uploaded ? new Date(head.uploaded).toISOString() : null,
        downloadUrl: await formatDownloadUrl(entry.virtualPath, { isOwner: true, manifest, env, dockOrigin }),
        visibility: isOwnerOnlyPath(manifest, entry.virtualPath) ? 'owner' : 'public',
      })
    }
  }

  return {
    prefix,
    items: [
      ...Array.from(folders.values()).sort((a, b) => a.name.localeCompare(b.name)),
      ...Array.from(files.values()).sort((a, b) => a.name.localeCompare(b.name)),
    ],
    nextCursor: page.truncated ? page.cursor ?? null : null,
  }
}

export async function ownerSearchFiles({ bucket, rootPrefix, query, limit, env, dockOrigin }) {
  const manifest = await loadR2FolderManifest(bucket, rootPrefix)
  const q = query.trim().toLowerCase()
  const objects = await listAllR2Objects(bucket, rootPrefix)
  const results = new Map()

  for (const obj of objects) {
    if (!obj.key || obj.key.endsWith('/') || !obj.key.startsWith(rootPrefix)) continue
    const physical = obj.key.slice(rootPrefix.length)
    if (manifest.virtualToSource.has(physical) || isHiddenSystemPath(physical)) continue
    const virtual = virtualPathForSource(manifest, physical)
    if (!virtual || isHiddenSystemPath(virtual) || !virtual.toLowerCase().includes(q)) continue
    results.set(virtual, {
      path: virtual,
      name: virtual.split('/').pop(),
      size: typeof obj.size === 'number' ? obj.size : null,
      lastModified: obj.uploaded ? new Date(obj.uploaded).toISOString() : null,
      downloadUrl: await formatDownloadUrl(virtual, { isOwner: true, manifest, env, dockOrigin }),
      visibility: isOwnerOnlyPath(manifest, virtual) ? 'owner' : 'public',
    })
  }

  for (const entry of manifest.entries) {
    const virtual = entry.virtualPath
    if (results.has(virtual) || isHiddenSystemPath(virtual) || !virtual.toLowerCase().includes(q)) continue
    const key = keyForManifestSource(entry.fileName, manifest, rootPrefix)
    const head = await bucket.head(key)
    if (!head) continue
    results.set(virtual, {
      path: virtual,
      name: virtual.split('/').pop(),
      size: typeof head.size === 'number' ? head.size : null,
      lastModified: head.uploaded ? new Date(head.uploaded).toISOString() : null,
      downloadUrl: await formatDownloadUrl(virtual, { isOwner: true, manifest, env, dockOrigin }),
      visibility: isOwnerOnlyPath(manifest, virtual) ? 'owner' : 'public',
    })
  }

  const all = Array.from(results.values())
  const sliced = all.slice(0, limit)
  return { query: query.trim(), results: sliced, returned: sliced.length, truncated: all.length > limit }
}

export async function ownerGetFileInfo({ bucket, rootPrefix, path, env, dockOrigin }) {
  const manifest = await loadR2FolderManifest(bucket, rootPrefix)
  const key = await resolveR2ObjectKey(bucket, rootPrefix, manifest, path)
  if (!key) throw new Error('public-file-not-found')
  const head = await bucket.head(key)
  if (!head) throw new Error('public-file-not-found')
  return {
    path,
    name: path.split('/').pop(),
    size: typeof head.size === 'number' ? head.size : null,
    lastModified: head.uploaded ? new Date(head.uploaded).toISOString() : null,
    downloadUrl: await formatDownloadUrl(path, { isOwner: true, manifest, env, dockOrigin }),
    visibility: isOwnerOnlyPath(manifest, path) ? 'owner' : 'public',
  }
}

export async function ownerReadTextFile({ bucket, rootPrefix, path }) {
  const manifest = await loadR2FolderManifest(bucket, rootPrefix)
  const key = await resolveR2ObjectKey(bucket, rootPrefix, manifest, path)
  if (!key) throw new Error('public-file-not-found')
  const head = await bucket.head(key)
  if (!head) throw new Error('public-file-not-found')
  if (typeof head.size === 'number' && head.size > MAX_TEXT_FILE_BYTES) throw new Error('file-too-large')
  const obj = await bucket.get(key)
  if (!obj) throw new Error('public-file-not-found')
  const content = await obj.text()
  const sizeBytes = encoder.encode(content).byteLength
  if (sizeBytes > MAX_TEXT_FILE_BYTES) throw new Error('body-too-large')
  return { path, sizeBytes, content }
}

export function createR2RangeSource({ bucket, key, path, size, etag }) {
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_DOCUMENT_FILE_BYTES) {
    throw new Error('document-parse-failed')
  }
  const normalizedEtag = etag && !etag.startsWith('W/') ? etag : undefined

  async function openRange(start, endExclusive) {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(endExclusive) || start < 0 || endExclusive <= start || endExclusive > size) {
      throw new Error('document-parse-failed')
    }
    const length = endExclusive - start
    const obj = await bucket.get(key, {
      range: { offset: start, length },
      ...(normalizedEtag ? { onlyIf: { etagMatches: normalizedEtag.replace(/^"|"$/g, '') } } : {}),
    })
    if (!obj || !obj.body) throw new Error('document-source-changed')
    return new Response(obj.body, {
      status: 206,
      headers: {
        'Content-Range': `bytes ${start}-${endExclusive - 1}/${size}`,
        'Content-Length': String(length),
        ETag: normalizedEtag || `"${obj.etag || ''}"`,
      },
    })
  }

  async function readRange(start, endExclusive, maxBytes = 8 * 1024 * 1024 + 65557) {
    const length = endExclusive - start
    if (!Number.isSafeInteger(length) || length <= 0 || length > maxBytes) throw new Error('document-parse-failed')
    const response = await openRange(start, endExclusive)
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength !== length) throw new Error('document-source-changed')
    return bytes
  }

  return { path, size, etag: normalizedEtag || '"r2-etag"', openRange, readRange }
}

export async function ownerReadDocumentFile({ bucket, rootPrefix, path, extension }) {
  const manifest = await loadR2FolderManifest(bucket, rootPrefix)
  const key = await resolveR2ObjectKey(bucket, rootPrefix, manifest, path)
  if (!key) throw new Error('public-file-not-found')
  const head = await bucket.head(key)
  if (!head) throw new Error('public-file-not-found')
  const size = head.size
  if (!Number.isSafeInteger(size) || size <= 0) throw new Error('document-parse-failed')
  if (size > MAX_DOCUMENT_FILE_BYTES) throw new Error('document-too-large')
  const etag = head.httpEtag || (head.etag ? `"${head.etag}"` : '"r2-etag"')
  const source = createR2RangeSource({ bucket, key, path, size, etag })

  if (extension === 'pdf') {
    const first = await parsePdfShard(source, 1, 1, MAX_DOCUMENT_TEXT_BYTES)
    if (first.pageCount === 1 || first.truncated) {
      if (!first.content.trim()) throw new Error('document-parse-failed')
      return { path, fileType: extension, sizeBytes: size, content: first.content, truncated: first.truncated }
    }
    const remaining = await parsePdfShard(source, 2, first.pageCount, Math.max(0, MAX_DOCUMENT_TEXT_BYTES - encoder.encode(first.content).byteLength - 2))
    const combined = [first.content, remaining.content].filter(Boolean).join('\n\n').trim()
    if (!combined) throw new Error('document-parse-failed')
    return { path, fileType: extension, sizeBytes: size, content: combined, truncated: first.truncated || remaining.truncated }
  }

  const entries = await parseZipDirectory(source)
  const selected = selectOfficeEntries(entries, extension)
  const parsed = await parseZipEntryTasks(source, selected, MAX_DOCUMENT_TEXT_BYTES)
  const combined = parsed.results.map(item => item.content).filter(Boolean).join('\n\n').trim()
  if (!combined) throw new Error('document-parse-failed')
  return { path, fileType: extension, sizeBytes: size, content: combined, truncated: parsed.truncated }
}

export async function handleSignedFileDownload(request, env) {
  const url = new URL(request.url)
  const token = url.searchParams.get('token')
  const verified = await verifyFileDownloadToken(token, env)
  if (!verified) {
    return new Response(JSON.stringify({ error: 'Invalid or expired download link.' }), {
      status: 403,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  }
  if (!env.DOCK_BUCKET) {
    return new Response(JSON.stringify({ error: 'Storage binding unavailable.' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store' },
    })
  }

  const rootPrefix = normalizeRootPrefix(env.DOCK_ROOT_PREFIX)
  const manifest = await loadR2FolderManifest(env.DOCK_BUCKET, rootPrefix)
  const key = await resolveR2ObjectKey(env.DOCK_BUCKET, rootPrefix, manifest, verified.path)
  if (!key) return new Response('Not found.', { status: 404, headers: { 'Cache-Control': 'private, no-store' } })

  const head = await env.DOCK_BUCKET.head(key)
  if (!head) return new Response('Not found.', { status: 404, headers: { 'Cache-Control': 'private, no-store' } })

  const filename = verified.path.split('/').pop() || 'download'
  const baseHeaders = {
    'Content-Type': head.httpMetadata?.contentType || contentTypeForPath(verified.path),
    'Cache-Control': 'private, no-store, max-age=0',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Accept-Ranges': 'bytes',
    'Content-Disposition': contentDisposition(filename),
    ...(head.httpEtag ? { ETag: head.httpEtag } : {}),
  }

  const rangeHeader = request.headers.get('Range')
  const range = parseByteRange(rangeHeader, head.size)
  if (range === 'unsatisfiable') {
    return new Response(null, {
      status: 416,
      headers: { ...baseHeaders, 'Content-Range': `bytes */${head.size}` },
    })
  }

  if (request.method === 'HEAD') {
    return new Response(null, {
      status: range ? 206 : 200,
      headers: {
        ...baseHeaders,
        'Content-Length': String(range ? range.length : head.size),
        ...(range ? { 'Content-Range': `bytes ${range.start}-${range.end}/${head.size}` } : {}),
      },
    })
  }

  const obj = await env.DOCK_BUCKET.get(key, range ? { range: { offset: range.offset, length: range.length } } : undefined)
  if (!obj) return new Response('Not found.', { status: 404, headers: { 'Cache-Control': 'private, no-store' } })

  return new Response(obj.body, {
    status: range ? 206 : 200,
    headers: {
      ...baseHeaders,
      'Content-Length': String(range ? range.length : head.size),
      ...(range ? { 'Content-Range': `bytes ${range.start}-${range.end}/${head.size}` } : {}),
    },
  })
}
