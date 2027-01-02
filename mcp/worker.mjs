import { dispatchShards, MAX_DOCUMENT_FILE_BYTES } from './range-shards.mjs'
import {
  authorizationServerMetadataResponse,
  buildWwwAuthenticate,
  DockMcpAuthDurableObject,
  handleOAuthRequest,
  protectedResourceMetadataResponse,
  serveIconResponse,
  verifyBearerToken,
  verifyOwnerSessionCookie,
} from './oauth.mjs'
import {
  handleSignedFileDownload,
  normalizeRootPrefix,
  ownerBrowseDirectory,
  ownerGetFileInfo,
  ownerReadDocumentFile,
  ownerReadTextFile,
  ownerSearchFiles,
} from './r2-owner.mjs'

export { DockMcpAuthDurableObject }

const DOCK_ORIGIN = 'https://dock.boomdee.dpdns.org'
const MCP_HOST = 'dock.boomdee.dpdns.org'
const DOCS_ORIGIN = 'https://docs.mcp.dock.boomdee.dpdns.org'
const MCP_PATHS = new Set(['/mcp', '/mcp/'])
const PROTECTED_RESOURCE_PATHS = new Set([
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-protected-resource/mcp',
  '/mcp/.well-known/oauth-protected-resource',
])
const AUTH_SERVER_PATHS = new Set([
  '/.well-known/oauth-authorization-server',
  '/.well-known/oauth-authorization-server/mcp/oauth',
  '/mcp/oauth/.well-known/oauth-authorization-server',
])
const MAX_REQUEST_BYTES = 64 * 1024
const MAX_UPSTREAM_BYTES = 2 * 1024 * 1024
const MAX_TEXT_FILE_BYTES = 128 * 1024
const REQUESTS_PER_MINUTE = 30
const DAILY_UNITS_PER_IP = 500
const GLOBAL_DAILY_UNITS = 10000
const SUPPORTED_PROTOCOLS = new Set(['2025-03-26', '2025-06-18', '2025-11-25', '2026-07-28'])
const CURRENT_PROTOCOL = '2026-07-28'
const PROTOCOL_META_KEY = 'io.modelcontextprotocol/protocolVersion'

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'json', 'csv', 'tsv', 'yaml', 'yml', 'xml', 'html', 'htm', 'js', 'mjs', 'cjs',
  'ts', 'tsx', 'jsx', 'css', 'scss', 'py', 'sh', 'sql', 'toml', 'ini', 'log', 'svg', 'rst', 'adoc', 'tex',
])

const TOOLS = [
  {
    name: 'browse_directory',
    description: 'Browse one Dock directory page visible under the current authorization scope (public-only, or including owner-protected folders for the GitHub owner). Use nextCursor to continue.',
    inputSchema: {
      type: 'object',
      properties: {
        prefix: { type: 'string', description: 'Relative directory path; omit or use an empty string for the root.', maxLength: 1024 },
        cursor: { type: 'string', description: 'Opaque cursor returned by the previous page.', maxLength: 8192 },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
  },
  {
    name: 'search_files',
    description: 'Search Dock files visible under the current authorization scope by path or name. Results are capped at 50.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Text to find in a file path or name.', minLength: 1, maxLength: 200 },
        limit: { type: 'integer', description: 'Maximum results to return (1–50). Defaults to 25.', minimum: 1, maximum: 50 },
      },
      required: ['query'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
  },
  {
    name: 'get_file_info',
    description: 'Get metadata for one file visible under the current authorization scope by its relative path.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Relative path of the file.', minLength: 1, maxLength: 1024 } },
      required: ['path'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
  },
  {
    name: 'get_download_link',
    description: 'Get a Dock download URL for a file. Owner-protected files return a short-lived signed URL when authorized as owner.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Relative path of the file.', minLength: 1, maxLength: 1024 } },
      required: ['path'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
  },
  {
    name: 'read_text_file',
    description: 'Read a text or source file up to 128 KiB within the current authorization scope. Binary files and larger files are not returned.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Relative path of the text file.', minLength: 1, maxLength: 1024 } },
      required: ['path'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
  },
  {
    name: 'read_file_content',
    description: 'Extract readable text from a text file, PDF, or modern Word, PowerPoint, or Excel document within the current authorization scope. Limits: 500 MiB source file, 500 MiB expanded Office XML, 128 KiB returned text. In public mode, PDF pages and independent Office XML entries may use five Workers concurrently; in owner mode, parsing currently runs sequentially in the main Worker via the R2 binding (large files may hit Worker CPU limits). XLSX/XLSM extraction outputs raw XML <t>/<v> values without resolving shared string indices, so full spreadsheet cell semantics are not preserved.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Relative path of the text or supported document file.', minLength: 1, maxLength: 1024 } },
      required: ['path'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
  },
]

const TOOL_COSTS = { search_files: 10, read_text_file: 5, read_file_content: 10 }

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...headers,
    },
  })
}

function rpcError(id, code, message, data, status = 200, headers = {}) {
  const error = { code, message }
  if (data !== undefined) error.data = data
  return jsonResponse({ jsonrpc: '2.0', id: id ?? null, error }, status, headers)
}

function isLocalhost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  return host === 'localhost' || host === '127.0.0.1' || host === '::1'
}

function validateOrigin(request) {
  const origin = request.headers.get('Origin')
  if (!origin) return { ok: true, origin: null }
  if (origin === 'null') return { ok: false }

  try {
    const parsed = new URL(origin)
    if (parsed.origin !== origin || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) {
      return { ok: false }
    }
    if (parsed.protocol === 'https:' && [DOCK_ORIGIN, DOCS_ORIGIN].includes(parsed.origin)) {
      return { ok: true, origin }
    }
    if (parsed.protocol === 'http:' && isLocalhost(parsed.hostname) && parsed.port) {
      return { ok: true, origin }
    }
  } catch {
    return { ok: false }
  }
  return { ok: false }
}

function corsHeaders(origin) {
  if (!origin) return {}
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type, accept, authorization, mcp-protocol-version, mcp-method, mcp-name',
    'Access-Control-Expose-Headers': 'WWW-Authenticate',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  }
}

async function readLimitedText(stream, maxBytes) {
  if (!stream) return ''
  const reader = stream.getReader()
  const chunks = []
  let total = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel()
        throw new Error('body-too-large')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(bytes)
}

async function readJsonResponse(response, maxBytes = MAX_UPSTREAM_BYTES) {
  const contentType = (response.headers.get('Content-Type') || '').toLowerCase()
  if (!contentType.includes('application/json')) throw new Error('upstream-invalid-response')
  const text = await readLimitedText(response.body, maxBytes)
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('upstream-invalid-response')
  }
}

async function dockJson(pathname, params = {}) {
  const url = new URL(pathname, DOCK_ORIGIN)
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }
  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: { Accept: 'application/json' },
    redirect: 'manual',
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(response.status === 401 || response.status === 404 ? 'public-file-not-found' : 'dock-unavailable')
  }
  return readJsonResponse(response)
}

async function normalizePath(value, allowEmpty = false) {
  if (typeof value !== 'string' || value.length > 1024 || value.includes('\0') || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new Error('Invalid path.')
  }
  const segments = value.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean)
  if (!allowEmpty && segments.length === 0) throw new Error('A file path is required.')
  if (
    segments.some(
      segment =>
        segment === '.' ||
        segment === '..' ||
        segment.toLowerCase() === '.password' ||
        segment.toLowerCase() === 'folder.yaml' ||
        segment.includes('\\')
    )
  ) {
    throw new Error('This path is not available.')
  }
  return segments.join('/')
}

function publicDownloadUrl(relativePath) {
  const url = new URL('/api/raw/', DOCK_ORIGIN)
  url.searchParams.set('path', `/${relativePath}`)
  url.searchParams.set('download', '1')
  return url.toString()
}

function safeFileInfo(file, fallbackPath) {
  return {
    path: typeof file.id === 'string' ? file.id : fallbackPath,
    name: typeof file.name === 'string' ? file.name : fallbackPath.split('/').pop(),
    size: Number.isFinite(Number(file.size)) ? Number(file.size) : null,
    lastModified: typeof file.lastModifiedDateTime === 'string' ? file.lastModifiedDateTime : null,
    downloadUrl: publicDownloadUrl(fallbackPath),
  }
}

function resultText(value, isError = false) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  return { content: [{ type: 'text', text }], ...(isError ? { isError: true } : {}) }
}

function visibleError(error) {
  if (error?.message === 'public-file-not-found') return 'Public file not found.'
  if (error?.message === 'path-not-a-file') return 'The requested path is not a public file.'
  if (error?.message === 'unsupported-text-file') return 'This file type is not supported by read_text_file.'
  if (error?.message === 'file-too-large') return 'Text files larger than 128 KiB cannot be read through MCP.'
  if (error?.message === 'unsupported-document-file') return 'This file type is not supported by read_file_content.'
  if (error?.message === 'document-too-large') return 'Documents larger than 500 MiB cannot be read through MCP.'
  if (error?.message === 'document-expansion-too-large') return 'The document expands beyond the 500 MiB MCP processing limit.'
  if (error?.message === 'document-parser-unavailable') return 'The collaborative parser Workers are not configured or available.'
  if (error?.message === 'document-source-changed') return 'The file changed during reading; retry the request.'
  if (error?.message === 'document-range-limit') return 'The document required too many range reads to finish safely.'
  if (error?.message === 'document-parse-failed') return 'Dock could not extract readable text from this document.'
  if (error?.message === 'body-too-large') return 'The file exceeds the MCP text response limit.'
  if (error?.message === 'Invalid path.' || error?.message === 'A file path is required.' || error?.message === 'This path is not available.') return error.message
  return 'Dock could not complete this read-only request.'
}

async function getFileInfo(path) {
  const normalized = await normalizePath(path)
  const data = await dockJson('/api/', { path: normalized })
  if (!data || !data.file || typeof data.file !== 'object') throw new Error('path-not-a-file')
  return safeFileInfo(data.file, normalized)
}

async function readTextFile(path) {
  const normalized = await normalizePath(path)
  const extension = normalized.includes('.') ? normalized.split('.').pop().toLowerCase() : ''
  if (!TEXT_EXTENSIONS.has(extension)) throw new Error('unsupported-text-file')

  const url = new URL('/api/raw/', DOCK_ORIGIN)
  url.searchParams.set('path', `/${normalized}`)
  const head = await fetch(url.toString(), { method: 'HEAD', headers: { Accept: '*/*' }, redirect: 'manual' })
  if (!head.ok) {
    await head.body?.cancel()
    throw new Error(head.status === 401 || head.status === 404 ? 'public-file-not-found' : 'dock-unavailable')
  }
  const announcedLength = Number(head.headers.get('Content-Length'))
  if (Number.isFinite(announcedLength) && announcedLength > MAX_TEXT_FILE_BYTES) throw new Error('file-too-large')

  const response = await fetch(url.toString(), { method: 'GET', headers: { Accept: '*/*' }, redirect: 'manual' })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(response.status === 401 || response.status === 404 ? 'public-file-not-found' : 'dock-unavailable')
  }
  const content = await readLimitedText(response.body, MAX_TEXT_FILE_BYTES)
  return { path: normalized, sizeBytes: new TextEncoder().encode(content).byteLength, content }
}

async function readDocumentMetadata(path) {
  const url = new URL('/api/raw/', DOCK_ORIGIN)
  url.searchParams.set('path', `/${path}`)
  const head = await fetch(url.toString(), { method: 'HEAD', headers: { Accept: '*/*' }, redirect: 'manual' })
  if (!head.ok) {
    await head.body?.cancel()
    throw new Error(head.status === 401 || head.status === 404 ? 'public-file-not-found' : 'dock-unavailable')
  }
  const size = Number(head.headers.get('Content-Length'))
  if (Number.isSafeInteger(size) && size > MAX_DOCUMENT_FILE_BYTES) throw new Error('document-too-large')
  if (!Number.isSafeInteger(size) || size <= 0) throw new Error('document-parse-failed')
  const etag = head.headers.get('ETag')
  if (typeof etag !== 'string' || etag.length < 2 || etag.length > 256 || etag.startsWith('W/')) throw new Error('document-parse-failed')
  return { size, etag }
}

async function readFileContent(path, env) {
  const normalized = await normalizePath(path)
  const extension = normalized.includes('.') ? normalized.split('.').pop().toLowerCase() : ''
  if (TEXT_EXTENSIONS.has(extension)) {
    const text = await readTextFile(normalized)
    return { ...text, fileType: extension, truncated: false }
  }
  const wordExtensions = new Set(['docx', 'docm'])
  const presentationExtensions = new Set(['pptx', 'pptm'])
  const spreadsheetExtensions = new Set(['xlsx', 'xlsm'])
  if (extension !== 'pdf' && !wordExtensions.has(extension) && !presentationExtensions.has(extension) && !spreadsheetExtensions.has(extension)) {
    throw new Error('unsupported-document-file')
  }

  const { size, etag } = await readDocumentMetadata(normalized)
  const extracted = await dispatchShards({ extension, path: normalized, size, etag, env })
  if (!extracted.content.trim()) throw new Error('document-parse-failed')
  return { path: normalized, fileType: extension, sizeBytes: size, ...extracted }
}

async function callTool(name, args = {}, env, auth = { role: 'anonymous' }) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Invalid tool arguments.')
  const useOwnerR2 = auth?.role === 'owner' && Boolean(env?.DOCK_BUCKET)
  const rootPrefix = normalizeRootPrefix(env?.DOCK_ROOT_PREFIX || '浙江初中八年级上册教材')

  if (name === 'browse_directory') {
    const prefix = await normalizePath(args.prefix ?? '', true)
    const cursor = args.cursor
    if (cursor !== undefined && (typeof cursor !== 'string' || cursor.length > 8192)) throw new Error('Invalid page cursor.')
    if (useOwnerR2) {
      return ownerBrowseDirectory({ bucket: env.DOCK_BUCKET, rootPrefix, prefix, cursor, env, dockOrigin: DOCK_ORIGIN })
    }
    const data = await dockJson('/api/r2/', { prefix, cursor })
    const items = Array.isArray(data.items) ? data.items : []
    const safeItems = items.map(item => {
      if (item?.type === 'folder') {
        return { type: 'folder', name: item.name, prefix: item.prefix }
      }
      if (item?.type === 'file' && typeof item.name === 'string') {
        const filePath = prefix ? `${prefix}/${item.name}` : item.name
        return {
          type: 'file',
          name: item.name,
          path: filePath,
          size: Number.isFinite(Number(item.size)) ? Number(item.size) : null,
          lastModified: typeof item.lastModified === 'string' ? item.lastModified : null,
          downloadUrl: publicDownloadUrl(filePath),
        }
      }
      return null
    }).filter(Boolean)
    return { prefix, items: safeItems, nextCursor: typeof data.nextCursor === 'string' ? data.nextCursor : null }
  }

  if (name === 'search_files') {
    if (typeof args.query !== 'string' || args.query.trim().length === 0 || args.query.length > 200) throw new Error('Enter a search query of 1–200 characters.')
    const limit = Number.isInteger(args.limit) ? Math.max(1, Math.min(50, args.limit)) : 25
    if (useOwnerR2) {
      return ownerSearchFiles({ bucket: env.DOCK_BUCKET, rootPrefix, query: args.query, limit, env, dockOrigin: DOCK_ORIGIN })
    }
    const matches = await dockJson('/api/search/', { q: args.query.trim() })
    if (!Array.isArray(matches)) throw new Error('dock-unavailable')
    const results = matches.slice(0, limit).map(item => {
      const path = typeof item.id === 'string' ? item.id : String(item.path || '').replace(/^\/+/, '')
      if (!path) return null
      return {
        path,
        name: typeof item.name === 'string' ? item.name : path.split('/').pop(),
        size: Number.isFinite(Number(item.size)) ? Number(item.size) : null,
        lastModified: typeof item.lastModifiedDateTime === 'string' ? item.lastModifiedDateTime : null,
        downloadUrl: publicDownloadUrl(path),
      }
    }).filter(Boolean)
    return { query: args.query.trim(), results, returned: results.length, truncated: matches.length > limit }
  }

  if (name === 'get_file_info') {
    if (useOwnerR2) {
      const path = await normalizePath(args.path)
      return ownerGetFileInfo({ bucket: env.DOCK_BUCKET, rootPrefix, path, env, dockOrigin: DOCK_ORIGIN })
    }
    return getFileInfo(args.path)
  }

  if (name === 'get_download_link') {
    const file = useOwnerR2
      ? await ownerGetFileInfo({
          bucket: env.DOCK_BUCKET,
          rootPrefix,
          path: await normalizePath(args.path),
          env,
          dockOrigin: DOCK_ORIGIN,
        })
      : await getFileInfo(args.path)
    return { path: file.path, name: file.name, downloadUrl: file.downloadUrl }
  }

  if (name === 'read_text_file') {
    if (useOwnerR2) {
      const normalized = await normalizePath(args.path)
      const extension = normalized.includes('.') ? normalized.split('.').pop().toLowerCase() : ''
      if (!TEXT_EXTENSIONS.has(extension)) throw new Error('unsupported-text-file')
      return ownerReadTextFile({ bucket: env.DOCK_BUCKET, rootPrefix, path: normalized })
    }
    return readTextFile(args.path)
  }
  if (name === 'read_file_content') {
    if (useOwnerR2) {
      const normalized = await normalizePath(args.path)
      const extension = normalized.includes('.') ? normalized.split('.').pop().toLowerCase() : ''
      if (TEXT_EXTENSIONS.has(extension)) {
        const text = await ownerReadTextFile({ bucket: env.DOCK_BUCKET, rootPrefix, path: normalized })
        return { ...text, fileType: extension, truncated: false }
      }
      const supported = new Set(['pdf', 'docx', 'docm', 'pptx', 'pptm', 'xlsx', 'xlsm'])
      if (!supported.has(extension)) throw new Error('unsupported-document-file')
      return ownerReadDocumentFile({ bucket: env.DOCK_BUCKET, rootPrefix, path: normalized, extension })
    }
    return readFileContent(args.path, env)
  }

  throw new Error('Unknown tool.')
}

function toolCost(message) {
  if (message?.method !== 'tools/call') return 1
  const name = message?.params?.name
  return TOOL_COSTS[name] || 1
}

async function sha256Hex(value) {
  const bytes = new TextEncoder().encode(value)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

async function checkQuota(request, env, message) {
  const ipAddress = request.headers.get('CF-Connecting-IP') || 'unknown'
  const ipHash = await sha256Hex(ipAddress)
  const id = env.MCP_QUOTA.idFromName('dock-mcp-global')
  const stub = env.MCP_QUOTA.get(id)
  const response = await stub.fetch('https://quota.internal/consume', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ipHash, cost: toolCost(message), now: Date.now() }),
  })
  if (!response.ok) throw new Error('quota-backend-unavailable')
  return response.json()
}

function quotaHeaders(result, origin) {
  return {
    ...corsHeaders(origin),
    'X-MCP-RateLimit-Limit': String(REQUESTS_PER_MINUTE),
    'X-MCP-RateLimit-Remaining': String(result.rateRemaining ?? 0),
    'X-MCP-Daily-Unit-Limit': String(DAILY_UNITS_PER_IP),
    'X-MCP-Daily-Units-Remaining': String(result.ipUnitsRemaining ?? 0),
    ...(result.retryAfter ? { 'Retry-After': String(result.retryAfter) } : {}),
  }
}

function validateProtocolHeaders(request, message) {
  const headerVersion = request.headers.get('MCP-Protocol-Version')
  const params = message.params && typeof message.params === 'object' && !Array.isArray(message.params) ? message.params : {}
  const bodyVersion = params?._meta?.[PROTOCOL_META_KEY] || (message.method === 'initialize' ? params.protocolVersion : undefined)
  const version = headerVersion || (message.method === 'initialize' ? params.protocolVersion : '2025-03-26')

  if (version && !SUPPORTED_PROTOCOLS.has(version)) {
    return { status: 400, code: -32022, message: 'Unsupported protocol version.', data: { supported: [...SUPPORTED_PROTOCOLS], requested: version } }
  }
  if (headerVersion && bodyVersion !== undefined && bodyVersion !== headerVersion) {
    return { status: 400, code: -32020, message: 'MCP-Protocol-Version does not match request metadata.' }
  }
  if ((!headerVersion && bodyVersion === CURRENT_PROTOCOL) || (headerVersion === CURRENT_PROTOCOL && bodyVersion !== headerVersion)) {
    return { status: 400, code: -32020, message: 'MCP-Protocol-Version header and request metadata are required and must match.' }
  }
  if (headerVersion === CURRENT_PROTOCOL) {
    if (request.headers.get('Mcp-Method') !== message.method) {
      return { status: 400, code: -32020, message: 'Mcp-Method does not match the JSON-RPC method.' }
    }
    if (message.method === 'tools/call' && request.headers.get('Mcp-Name') !== params.name) {
      return { status: 400, code: -32020, message: 'Mcp-Name does not match the tool name.' }
    }
  }
  return null
}

async function readRpcMessage(request) {
  const contentLength = Number(request.headers.get('Content-Length'))
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) throw new Error('body-too-large')
  const text = await readLimitedText(request.body, MAX_REQUEST_BYTES)
  try {
    const parsed = JSON.parse(text)
    if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error('invalid-rpc')
    return parsed
  } catch {
    throw new Error('invalid-rpc')
  }
}

async function handleRpc(request, message, origin, quota, env, auth = { role: 'anonymous' }) {
  const hasId = Object.prototype.hasOwnProperty.call(message, 'id')
  const id = hasId ? message.id : null
  const responseHeaders = quotaHeaders(quota, origin)

  if (message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return rpcError(id, -32600, 'Invalid JSON-RPC request.', undefined, 400, responseHeaders)
  }
  if (hasId && !(typeof id === 'string' || typeof id === 'number' || id === null)) {
    return rpcError(null, -32600, 'Invalid JSON-RPC request id.', undefined, 400, responseHeaders)
  }

  const protocolError = validateProtocolHeaders(request, message)
  if (protocolError) return rpcError(id, protocolError.code, protocolError.message, protocolError.data, protocolError.status, responseHeaders)

  if (!hasId) {
    if (message.method.startsWith('notifications/')) return new Response(null, { status: 202, headers: { ...responseHeaders } })
    return new Response(null, { status: 202, headers: { ...responseHeaders } })
  }

  if (message.method === 'initialize') {
    const requested = message.params?.protocolVersion
    if (requested && !SUPPORTED_PROTOCOLS.has(requested)) {
      return rpcError(id, -32602, 'Unsupported protocol version.', { supportedVersions: [...SUPPORTED_PROTOCOLS] }, 400, responseHeaders)
    }
    return jsonResponse({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: requested || CURRENT_PROTOCOL,
        capabilities: { tools: {} },
        serverInfo: { name: 'Dock Files', version: '1.0.0' },
        instructions:
          auth?.role === 'owner'
            ? 'Read-only owner access to Dock files, including folder.yaml-protected folders. No upload or write operations are available.'
            : 'Read-only access to Dock public files. Protected folders are hidden by Dock. No upload or write operations are available.',
      },
    }, 200, responseHeaders)
  }

  if (message.method === 'ping') return jsonResponse({ jsonrpc: '2.0', id, result: {} }, 200, responseHeaders)
  if (message.method === 'tools/list') return jsonResponse({ jsonrpc: '2.0', id, result: { tools: TOOLS } }, 200, responseHeaders)

  if (message.method === 'tools/call') {
    if (typeof message.params?.name !== 'string') return rpcError(id, -32602, 'Tool name is required.', undefined, 400, responseHeaders)
    try {
      const result = await callTool(message.params.name, message.params.arguments || {}, env, auth)
      return jsonResponse({ jsonrpc: '2.0', id, result: resultText(result) }, 200, responseHeaders)
    } catch (error) {
      return jsonResponse({ jsonrpc: '2.0', id, result: resultText(visibleError(error), true) }, 200, responseHeaders)
    }
  }

  const isCurrent = request.headers.get('MCP-Protocol-Version') === CURRENT_PROTOCOL
  return rpcError(id, -32601, 'Method not found.', undefined, isCurrent ? 404 : 200, responseHeaders)
}

function quotaDeniedResponse(message, result, origin) {
  const headers = quotaHeaders(result, origin)
  return rpcError(message && Object.prototype.hasOwnProperty.call(message, 'id') ? message.id : null, -32029,
    result.reason === 'global-daily' ? 'Dock MCP daily service quota has been reached.' : 'Dock MCP rate or daily quota has been reached.',
    { retryAfterSeconds: result.retryAfter, reason: result.reason }, 429, headers)
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (url.hostname.toLowerCase() !== MCP_HOST) return new Response('Forbidden.', { status: 403 })

    if (PROTECTED_RESOURCE_PATHS.has(url.pathname)) {
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS' } })
      if (request.method !== 'GET') return new Response('Method not allowed.', { status: 405 })
      return protectedResourceMetadataResponse()
    }
    if (AUTH_SERVER_PATHS.has(url.pathname)) {
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS' } })
      if (request.method !== 'GET') return new Response('Method not allowed.', { status: 405 })
      return authorizationServerMetadataResponse()
    }
    if (url.pathname === '/mcp/assets/icon.png' && request.method === 'GET') {
      return serveIconResponse()
    }
    if (url.pathname === '/mcp/file' && (request.method === 'GET' || request.method === 'HEAD')) {
      let ownerAuthenticated = false
      try {
        ownerAuthenticated = Boolean(await verifyOwnerSessionCookie(request, env))
      } catch {
        return jsonResponse({ error: 'Owner authentication service unavailable.' }, 503)
      }
      if (!ownerAuthenticated) {
        try {
          const auth = await verifyBearerToken(request, env)
          const expectedId = String(env?.OWNER_GITHUB_ID ?? '102970970')
          const expectedLogin = String(env?.OWNER_GITHUB_LOGIN ?? 'BOOMDEE').toLowerCase()
          ownerAuthenticated = Boolean(
            auth.valid &&
            auth.role === 'owner' &&
            String(auth.githubId || '') === expectedId &&
            String(auth.githubLogin || '').toLowerCase() === expectedLogin
          )
        } catch {
          return jsonResponse({ error: 'Owner authentication service unavailable.' }, 503)
        }
      }
      if (!ownerAuthenticated) return jsonResponse({ error: 'Owner authentication required.' }, 403)
      return handleSignedFileDownload(request, env)
    }
    if (url.pathname.startsWith('/mcp/oauth/')) {
      return handleOAuthRequest(request, env)
    }

    if (!MCP_PATHS.has(url.pathname)) return new Response('Not found.', { status: 404 })

    const originCheck = validateOrigin(request)
    if (!originCheck.ok) return jsonResponse({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Origin not allowed.' } }, 403)
    const origin = originCheck.origin

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) })
    }

    // OAuth 2.1 Bearer authentication (clients launch consent page with "在不使用OAuth的情况下继续" and "使用GitHub继续")
    let auth = { present: false, valid: false, role: 'anonymous' }
    try {
      auth = await verifyBearerToken(request, env)
    } catch {
      return jsonResponse({ error: 'OAuth authentication service unavailable.' }, 503, corsHeaders(origin))
    }
    if (!auth.valid) {
      return jsonResponse(
        {
          error: auth.present ? 'invalid_token' : 'authorization_required',
          message: auth.present
            ? 'Access token is invalid or expired.'
            : 'Authorize via OAuth to choose GitHub owner login or continue without OAuth.',
        },
        401,
        {
          ...corsHeaders(origin),
          'WWW-Authenticate': buildWwwAuthenticate(auth.present ? 'invalid_token' : undefined),
        }
      )
    }

    let message = null
    if (request.method === 'POST') {
      const contentType = (request.headers.get('Content-Type') || '').toLowerCase()
      if (!contentType.includes('application/json')) {
        try {
          const quota = await checkQuota(request, env, null)
          if (!quota.allowed) return quotaDeniedResponse(null, quota, origin)
        } catch {
          return jsonResponse({ error: 'MCP quota service unavailable.' }, 503, corsHeaders(origin))
        }
        return jsonResponse({ error: 'Content-Type must be application/json.' }, 415, corsHeaders(origin))
      }

      try {
        message = await readRpcMessage(request)
      } catch (error) {
        try {
          const quota = await checkQuota(request, env, null)
          if (!quota.allowed) return quotaDeniedResponse(null, quota, origin)
        } catch {
          return jsonResponse({ error: 'MCP quota service unavailable.' }, 503, corsHeaders(origin))
        }
        const status = error?.message === 'body-too-large' ? 413 : 400
        return rpcError(null, -32700, error?.message === 'body-too-large' ? 'Request body is too large.' : 'Invalid JSON body.', undefined, status, corsHeaders(origin))
      }
    }

    let quota
    try {
      quota = await checkQuota(request, env, message)
    } catch {
      return jsonResponse({ error: 'MCP quota service unavailable.' }, 503, corsHeaders(origin))
    }
    if (!quota.allowed) return quotaDeniedResponse(message, quota, origin)

    const quotaResponseHeaders = quotaHeaders(quota, origin)
    if (request.method !== 'POST') {
      return jsonResponse({ error: 'Method not allowed.', endpoint: '/mcp', allowed: ['POST'] }, 405, { ...quotaResponseHeaders, Allow: 'POST, OPTIONS' })
    }

    const accept = (request.headers.get('Accept') || '').toLowerCase()
    if (accept && (!accept.includes('application/json') || !accept.includes('text/event-stream'))) {
      return jsonResponse({ error: 'Accept must include application/json and text/event-stream.' }, 406, quotaResponseHeaders)
    }
    return handleRpc(request, message, origin, quota, env, auth)
  },
}

export class DockMcpQuotaDurableObject {
  constructor(state) {
    this.state = state
    this.sql = state.storage.sql
    this.sql.exec(`CREATE TABLE IF NOT EXISTS mcp_usage (
      scope_key TEXT PRIMARY KEY,
      minute_bucket INTEGER NOT NULL,
      minute_count INTEGER NOT NULL,
      day_bucket TEXT NOT NULL,
      day_units INTEGER NOT NULL,
      last_seen INTEGER NOT NULL
    )`)
    this.sql.exec('CREATE TABLE IF NOT EXISTS mcp_meta (meta_key TEXT PRIMARY KEY, meta_value TEXT NOT NULL)')
  }

  async fetch(request) {
    if (request.method !== 'POST') return new Response('Method not allowed.', { status: 405 })
    let input
    try {
      input = await request.json()
    } catch {
      return jsonResponse({ allowed: false, reason: 'invalid-request' }, 400)
    }
    if (!input || !/^[a-f0-9]{64}$/.test(input.ipHash || '')) return jsonResponse({ allowed: false, reason: 'invalid-client' }, 400)

    const now = Number.isFinite(input.now) ? Math.floor(input.now) : Date.now()
    const cost = Number.isInteger(input.cost) ? Math.max(1, Math.min(100, input.cost)) : 1
    const minuteBucket = Math.floor(now / 60000)
    const dayBucket = new Date(now).toISOString().slice(0, 10)
    const ipKey = `ip:${input.ipHash}`

    const cleanup = this.sql.exec("SELECT meta_value FROM mcp_meta WHERE meta_key = 'cleanup_day'").toArray()[0]
    if (cleanup?.meta_value !== dayBucket) {
      this.sql.exec("DELETE FROM mcp_usage WHERE scope_key <> 'global' AND day_bucket < ?", dayBucket)
      this.sql.exec("INSERT INTO mcp_meta (meta_key, meta_value) VALUES ('cleanup_day', ?) ON CONFLICT(meta_key) DO UPDATE SET meta_value = excluded.meta_value", dayBucket)
    }

    const ipRow = this.sql.exec('SELECT minute_bucket, minute_count, day_bucket, day_units FROM mcp_usage WHERE scope_key = ?', ipKey).toArray()[0]
    const globalRow = this.sql.exec("SELECT minute_bucket, minute_count, day_bucket, day_units FROM mcp_usage WHERE scope_key = 'global'").toArray()[0]
    const ipMinuteCount = ipRow && Number(ipRow.minute_bucket) === minuteBucket ? Number(ipRow.minute_count) : 0
    const ipDayUnits = ipRow && ipRow.day_bucket === dayBucket ? Number(ipRow.day_units) : 0
    const globalDayUnits = globalRow && globalRow.day_bucket === dayBucket ? Number(globalRow.day_units) : 0

    let reason = null
    let retryAfter = 0
    if (ipMinuteCount >= REQUESTS_PER_MINUTE) {
      reason = 'per-minute'
      retryAfter = Math.max(1, Math.ceil(((minuteBucket + 1) * 60000 - now) / 1000))
    } else if (ipDayUnits + cost > DAILY_UNITS_PER_IP) {
      reason = 'ip-daily'
      retryAfter = Math.max(1, Math.ceil((Date.parse(`${dayBucket}T00:00:00Z`) + 86400000 - now) / 1000))
    } else if (globalDayUnits + cost > GLOBAL_DAILY_UNITS) {
      reason = 'global-daily'
      retryAfter = Math.max(1, Math.ceil((Date.parse(`${dayBucket}T00:00:00Z`) + 86400000 - now) / 1000))
    }

    if (reason) {
      if (reason === 'ip-daily' || reason === 'global-daily') {
        this.upsertUsage(ipKey, minuteBucket, dayBucket, 0, now, 0)
      }
      return jsonResponse({
        allowed: false,
        reason,
        retryAfter,
        rateRemaining: Math.max(0, REQUESTS_PER_MINUTE - ipMinuteCount - (reason === 'per-minute' ? 0 : 1)),
        ipUnitsRemaining: Math.max(0, DAILY_UNITS_PER_IP - ipDayUnits),
      })
    }

    this.upsertUsage(ipKey, minuteBucket, dayBucket, cost, now)
    this.upsertUsage('global', minuteBucket, dayBucket, cost, now)
    return jsonResponse({
      allowed: true,
      rateRemaining: Math.max(0, REQUESTS_PER_MINUTE - ipMinuteCount - 1),
      ipUnitsRemaining: Math.max(0, DAILY_UNITS_PER_IP - ipDayUnits - cost),
    })
  }

  upsertUsage(scopeKey, minuteBucket, dayBucket, cost, now, dayUnits = cost) {
    this.sql.exec(`INSERT INTO mcp_usage (scope_key, minute_bucket, minute_count, day_bucket, day_units, last_seen)
      VALUES (?, ?, 1, ?, ?, ?)
      ON CONFLICT(scope_key) DO UPDATE SET
        minute_bucket = excluded.minute_bucket,
        minute_count = CASE WHEN mcp_usage.minute_bucket = excluded.minute_bucket THEN mcp_usage.minute_count + 1 ELSE 1 END,
        day_bucket = excluded.day_bucket,
        day_units = CASE WHEN mcp_usage.day_bucket = excluded.day_bucket THEN mcp_usage.day_units + excluded.day_units ELSE excluded.day_units END,
        last_seen = excluded.last_seen`, scopeKey, minuteBucket, dayBucket, dayUnits, now)
  }
}
