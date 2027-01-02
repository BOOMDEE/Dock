import test from 'node:test'
import assert from 'node:assert/strict'
import { deflateRawSync } from 'node:zlib'
import { createHmac } from 'node:crypto'
import mcpWorker from '../worker.mjs'
import { parseShardPayload } from '../range-shards.mjs'
import { verifyShardRequest } from '../shard-auth.mjs'
import { signOwnerSessionCookie, OWNER_SESSION_COOKIE_NAME } from '../oauth.mjs'
import { signFileDownloadToken } from '../r2-owner.mjs'

const shardSecret = 'dock-shard-test-secret-with-more-than-32-bytes'
const etag = '"dock-test-etag"'
const testBearerToken = 'dock-test-anonymous-token-0123456789abcdef'
const fileSessionSecret = 'dock-file-session-test-secret-over-32-bytes-long'

function crc32(bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function makeZip(files) {
  const encoder = new TextEncoder()
  const locals = []
  const centrals = []
  let localOffset = 0
  for (const [name, text] of Object.entries(files)) {
    const nameBytes = encoder.encode(name)
    const data = encoder.encode(text)
    const compressed = deflateRawSync(data)
    const checksum = crc32(data)
    const local = new Uint8Array(30 + nameBytes.length + compressed.length)
    const localView = new DataView(local.buffer)
    localView.setUint32(0, 0x04034b50, true)
    localView.setUint16(4, 20, true)
    localView.setUint16(6, 0x800, true)
    localView.setUint16(8, 8, true)
    localView.setUint32(14, checksum, true)
    localView.setUint32(18, compressed.length, true)
    localView.setUint32(22, data.length, true)
    localView.setUint16(26, nameBytes.length, true)
    local.set(nameBytes, 30)
    local.set(compressed, 30 + nameBytes.length)
    locals.push(local)

    const central = new Uint8Array(46 + nameBytes.length)
    const centralView = new DataView(central.buffer)
    centralView.setUint32(0, 0x02014b50, true)
    centralView.setUint16(4, 20, true)
    centralView.setUint16(6, 20, true)
    centralView.setUint16(8, 0x800, true)
    centralView.setUint16(10, 8, true)
    centralView.setUint32(16, checksum, true)
    centralView.setUint32(20, compressed.length, true)
    centralView.setUint32(24, data.length, true)
    centralView.setUint16(28, nameBytes.length, true)
    centralView.setUint32(42, localOffset, true)
    central.set(nameBytes, 46)
    centrals.push(central)
    localOffset += local.length
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0)
  const end = new Uint8Array(22)
  const endView = new DataView(end.buffer)
  endView.setUint32(0, 0x06054b50, true)
  endView.setUint16(8, centrals.length, true)
  endView.setUint16(10, centrals.length, true)
  endView.setUint32(12, centralSize, true)
  endView.setUint32(16, localOffset, true)
  const output = new Uint8Array(localOffset + centralSize + end.length)
  let offset = 0
  for (const part of [...locals, ...centrals, end]) {
    output.set(part, offset)
    offset += part.length
  }
  return output
}

function makePdf(pageTexts) {
  const encoder = new TextEncoder()
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pageTexts.map((_, index) => `${4 + index * 2} 0 R`).join(' ')}] /Count ${pageTexts.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  for (let index = 0; index < pageTexts.length; index += 1) {
    const pageId = 4 + index * 2
    const contentId = pageId + 1
    const text = pageTexts[index].replace(/[()\\]/g, '\\$&')
    const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`)
    objects.push(`<< /Length ${encoder.encode(stream).length} >>\nstream\n${stream}\nendstream`)
  }
  let source = '%PDF-1.4\n'
  const offsets = [0]
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(encoder.encode(source).length)
    source += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`
  }
  const xrefOffset = encoder.encode(source).length
  source += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let index = 1; index < offsets.length; index += 1) source += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`
  source += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`
  return encoder.encode(source)
}

function makeEnv({ allowed = true, reason = 'ip-daily' } = {}) {
  let consumed = 0
  let lastCost = null
  const quotaStub = {
    async fetch(_url, init) {
      consumed += 1
      const payload = JSON.parse(init.body)
      assert.match(payload.ipHash, /^[a-f0-9]{64}$/)
      lastCost = payload.cost
      return new Response(JSON.stringify(allowed
        ? { allowed: true, rateRemaining: 29, ipUnitsRemaining: 499 }
        : { allowed: false, reason, retryAfter: 3600, rateRemaining: 0, ipUnitsRemaining: 0 }), { status: 200 })
    },
  }
  const authStub = {
    async fetch(url, init) {
      const payload = JSON.parse(init.body)
      if (new URL(String(url)).pathname === '/token/verify' && payload.tokenHash) {
        return new Response(JSON.stringify({ valid: payload.tokenHash === testTokenHash, role: 'anonymous', scope: 'dock:public' }), { status: 200 })
      }
      return new Response(JSON.stringify({ valid: false }), { status: 404 })
    },
  }
  return {
    env: {
      MCP_QUOTA: { idFromName: () => 'global', get: () => quotaStub },
      MCP_AUTH: { idFromName: () => 'auth', get: () => authStub },
      WORKERS_SUBDOMAIN: 'boomdee',
      SHARD_HMAC_SECRET: shardSecret,
    },
    consumed: () => consumed,
    lastCost: () => lastCost,
  }
}

let testTokenHash = ''
test.before(async () => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(testBearerToken))
  testTokenHash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
})

function rpcRequest(message, headers = {}) {
  return new Request('https://dock.boomdee.dpdns.org/mcp', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${testBearerToken}`,
      ...headers,
    },
    body: JSON.stringify(message),
  })
}

async function withMockFetch(mock, callback) {
  const previous = globalThis.fetch
  globalThis.fetch = mock
  try { await callback() } finally { globalThis.fetch = previous }
}

function dockFetch(bytes, { calls = [], workerCalls = [] } = {}) {
  const mock = async (input, init = {}) => {
    const url = new URL(String(input))
    if (url.hostname.endsWith('.workers.dev')) {
      const request = new Request(url, init)
      const payload = await verifyShardRequest(request, shardSecret)
      assert.ok(payload, 'main Worker must sign every parser request')
      workerCalls.push({ host: url.hostname, payload })
      const result = await parseShardPayload(payload, { fetchImpl: mock })
      return new Response(JSON.stringify(result), { headers: { 'Content-Type': 'application/json' } })
    }
    assert.equal(url.hostname, 'dock.boomdee.dpdns.org')
    assert.equal(url.pathname, '/api/raw/')
    if (init.method === 'HEAD') return new Response(null, { status: 200, headers: { 'Content-Length': String(bytes.length), ETag: etag } })
    const range = init.headers?.Range
    if (range) {
      assert.equal(init.headers['If-Match'], etag)
      const [, startText, endText] = range.match(/^bytes=(\d+)-(\d+)$/)
      const start = Number(startText)
      const end = Number(endText) + 1
      calls.push({ start, end })
      return new Response(bytes.slice(start, end), { status: 206, headers: { 'Content-Range': `bytes ${start}-${end - 1}/${bytes.length}`, 'Content-Length': String(end - start), ETag: etag } })
    }
    return new Response(bytes, { status: 200, headers: { ETag: etag } })
  }
  return mock
}

test('initialize advertises a read-only Dock MCP server', async () => {
  const { env } = makeEnv()
  const response = await mcpWorker.fetch(rpcRequest({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } } }), env)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('X-MCP-RateLimit-Remaining'), '29')
  assert.equal(response.headers.get('X-MCP-Daily-Units-Remaining'), '499')
  const body = await response.json()
  assert.equal(body.result.serverInfo.name, 'Dock Files')
  assert.deepEqual(body.result.capabilities, { tools: {} })
})

test('tools/list exposes the read-only tool allowlist', async () => {
  const { env } = makeEnv()
  const response = await mcpWorker.fetch(rpcRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' }), env)
  assert.deepEqual((await response.json()).result.tools.map(tool => tool.name), ['browse_directory', 'search_files', 'get_file_info', 'get_download_link', 'read_text_file', 'read_file_content'])
})

test('2026 protocol requests validate protocol and method headers', async () => {
  const { env } = makeEnv()
  const params = { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } }
  const valid = await mcpWorker.fetch(rpcRequest({ jsonrpc: '2.0', id: 3, method: 'ping', params }, { 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'ping' }), env)
  assert.equal(valid.status, 200)
  const invalid = await mcpWorker.fetch(rpcRequest({ jsonrpc: '2.0', id: 4, method: 'ping', params }, { 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'tools/list' }), env)
  assert.equal(invalid.status, 400)
  assert.equal((await invalid.json()).error.code, -32020)
})

test('browse_directory strips storage keys and returns Dock download URLs', async () => {
  const { env } = makeEnv()
  await withMockFetch(async input => {
    const url = new URL(input)
    assert.equal(url.pathname, '/api/r2/')
    assert.equal(url.searchParams.get('prefix'), 'docs')
    return new Response(JSON.stringify({ prefix: 'docs', items: [{ type: 'folder', name: 'guide', prefix: 'docs/guide' }, { type: 'file', name: 'readme.md', size: 12, lastModified: '2025-01-01T00:00:00.000Z' }], nextCursor: null }), { headers: { 'Content-Type': 'application/json' } })
  }, async () => {
    const response = await mcpWorker.fetch(rpcRequest({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'browse_directory', arguments: { prefix: 'docs' } } }), env)
    const result = JSON.parse((await response.json()).result.content[0].text)
    assert.equal(result.items[1].path, 'docs/readme.md')
    assert.equal(result.items[1].downloadUrl, 'https://dock.boomdee.dpdns.org/api/raw/?path=%2Fdocs%2Freadme.md&download=1')
  })
})

test('path traversal and password files are rejected before Dock is queried', async () => {
  const { env } = makeEnv()
  await withMockFetch(async () => { throw new Error('Dock must not be called for blocked paths') }, async () => {
    for (const name of ['get_file_info', 'read_text_file']) {
      const path = name === 'get_file_info' ? '../secret.txt' : 'folder/.password'
      const response = await mcpWorker.fetch(rpcRequest({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name, arguments: { path } } }), env)
      assert.equal((await response.json()).result.isError, true)
    }
  })
})

test('get_file_info queries Dock with the relative path', async () => {
  const { env } = makeEnv()
  await withMockFetch(async input => {
    const url = new URL(input)
    assert.equal(url.pathname, '/api/')
    assert.equal(url.searchParams.get('path'), 'docs/readme.md')
    return new Response(JSON.stringify({ file: { id: 'docs/readme.md', name: 'readme.md', size: 42, lastModifiedDateTime: '2025-01-01T00:00:00.000Z' } }), { headers: { 'Content-Type': 'application/json' } })
  }, async () => {
    const response = await mcpWorker.fetch(rpcRequest({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'get_file_info', arguments: { path: 'docs/readme.md' } } }), env)
    const result = JSON.parse((await response.json()).result.content[0].text)
    assert.equal(result.path, 'docs/readme.md')
    assert.equal(result.size, 42)
  })
})

test('search returns public relative paths and charges 10 units', async () => {
  const { env, lastCost } = makeEnv()
  await withMockFetch(async input => {
    const url = new URL(input)
    assert.equal(url.pathname, '/api/search/')
    assert.equal(url.searchParams.get('q'), 'spec')
    return new Response(JSON.stringify([{ id: 'docs/spec.md', name: 'spec.md', size: 77 }]), { headers: { 'Content-Type': 'application/json' } })
  }, async () => {
    const response = await mcpWorker.fetch(rpcRequest({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'search_files', arguments: { query: 'spec' } } }), env)
    const result = JSON.parse((await response.json()).result.content[0].text)
    assert.equal(result.results[0].path, 'docs/spec.md')
    assert.equal(lastCost(), 10)
  })
})

test('read_text_file retains its existing 128 KiB response path', async () => {
  const { env, lastCost } = makeEnv()
  await withMockFetch(async (_input, init) => init.method === 'HEAD'
    ? new Response(null, { status: 200, headers: { 'Content-Length': '5' } })
    : new Response('hello', { status: 200 }), async () => {
    const response = await mcpWorker.fetch(rpcRequest({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'read_text_file', arguments: { path: 'docs/note.txt' } } }), env)
    const result = JSON.parse((await response.json()).result.content[0].text)
    assert.equal(result.content, 'hello')
    assert.equal(lastCost(), 5)
  })
})

test('one PDF is split across the main Worker and all four parser Workers with stable Range validation', async () => {
  const { env, lastCost } = makeEnv()
  const bytes = makePdf(['page-one', 'page-two', 'page-three', 'page-four', 'page-five'])
  const rangeCalls = []
  const workerCalls = []
  await withMockFetch(dockFetch(bytes, { calls: rangeCalls, workerCalls }), async () => {
    const response = await mcpWorker.fetch(rpcRequest({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'read_file_content', arguments: { path: 'reports/shared.pdf' } } }), env)
    const result = JSON.parse((await response.json()).result.content[0].text)
    assert.equal(result.fileType, 'pdf')
    assert.equal(result.sizeBytes, bytes.length)
    assert.equal(result.processingWorkers, 5)
    assert.equal(lastCost(), 10)
    assert.match(result.content, /page-one/)
    assert.equal(workerCalls.length, 4)
    assert.deepEqual(new Set(workerCalls.map(call => call.host)), new Set(['dock-mcp-pdf-worker.boomdee.workers.dev', 'dock-mcp-word-worker.boomdee.workers.dev', 'dock-mcp-slides-worker.boomdee.workers.dev', 'dock-mcp-sheets-worker.boomdee.workers.dev']))
    assert.ok(workerCalls.every(call => call.payload.path === 'reports/shared.pdf' && call.payload.sourceSize === bytes.length && call.payload.etag === etag))
    assert.ok(workerCalls.every(call => call.payload.type === 'pdf-pages'))
    assert.ok(rangeCalls.length > 0)
  })
})

test('DOCX streams one complete XML entry from the same source without whole-file buffering', async () => {
  const { env } = makeEnv()
  const bytes = makeZip({ 'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>Hello &amp; world</w:t></w:r></w:p></w:body></w:document>' })
  const workerCalls = []
  await withMockFetch(dockFetch(bytes, { workerCalls }), async () => {
    const response = await mcpWorker.fetch(rpcRequest({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'read_file_content', arguments: { path: 'reports/notes.docx' } } }), env)
    const result = JSON.parse((await response.json()).result.content[0].text)
    assert.equal(result.content, 'Document\nHello & world')
    assert.equal(result.fileType, 'docx')
    assert.equal(result.processingWorkers, 1)
    assert.equal(workerCalls.length, 0)
  })
})

test('PPTX slide XML entries are split and restored in slide order', async () => {
  const { env } = makeEnv()
  const bytes = makeZip({
    'ppt/slides/slide2.xml': '<p:sld><p:sp><a:p><a:r><a:t>Second</a:t></a:r></a:p></p:sp></p:sld>',
    'ppt/slides/slide1.xml': '<p:sld><p:sp><a:p><a:r><a:t>First</a:t></a:r></a:p></p:sp></p:sld>',
  })
  await withMockFetch(dockFetch(bytes), async () => {
    const response = await mcpWorker.fetch(rpcRequest({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'read_file_content', arguments: { path: 'slides/brief.pptx' } } }), env)
    const result = JSON.parse((await response.json()).result.content[0].text)
    assert.match(result.content, /Slide 1[\s\S]*First[\s\S]*Slide 2[\s\S]*Second/)
    assert.equal(result.processingWorkers, 2)
  })
})

test('XLSX reads shared strings and worksheet XML as separate complete entries', async () => {
  const { env } = makeEnv()
  const bytes = makeZip({
    'xl/sharedStrings.xml': '<sst><si><t>Name</t></si><si><t>Value</t></si></sst>',
    'xl/workbook.xml': '<workbook xmlns:r="r"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Tea</t></is></c><c r="B2"><v>3</v></c></row></sheetData></worksheet>',
  })
  await withMockFetch(dockFetch(bytes), async () => {
    const response = await mcpWorker.fetch(rpcRequest({ jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'read_file_content', arguments: { path: 'tables/summary.xlsx' } } }), env)
    const result = JSON.parse((await response.json()).result.content[0].text)
    assert.match(result.content, /Name[\s\S]*Value[\s\S]*Tea[\s\S]*3/)
    assert.equal(result.fileType, 'xlsx')
    assert.equal(result.processingWorkers, 2)
  })
})

test('read_file_content caps extracted document text and marks truncation', async () => {
  const { env } = makeEnv()
  const bytes = makeZip({ 'word/document.xml': `<w:document><w:body><w:p><w:r><w:t>${'R'.repeat(128 * 1024 + 42)}</w:t></w:r></w:p></w:body></w:document>` })
  await withMockFetch(dockFetch(bytes), async () => {
    const response = await mcpWorker.fetch(rpcRequest({ jsonrpc: '2.0', id: 17, method: 'tools/call', params: { name: 'read_file_content', arguments: { path: 'reports/long.docx' } } }), env)
    const result = JSON.parse((await response.json()).result.content[0].text)
    assert.equal(new TextEncoder().encode(result.content).byteLength, 128 * 1024)
    assert.equal(result.truncated, true)
  })
})

test('read_file_content rejects protected paths, legacy formats, and source files over 500 MiB', async () => {
  const { env } = makeEnv()
  let dockCalls = 0
  await withMockFetch(async (_input, init) => { dockCalls += 1; if (init.method === 'HEAD') return new Response(null, { status: 200, headers: { 'Content-Length': String(500 * 1024 * 1024 + 1), ETag: etag } }); throw new Error('GET/Range must not run above the limit') }, async () => {
    const blocked = await mcpWorker.fetch(rpcRequest({ jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 'read_file_content', arguments: { path: 'private/.password' } } }), env)
    assert.equal((await blocked.json()).result.isError, true)
    const unsupported = await mcpWorker.fetch(rpcRequest({ jsonrpc: '2.0', id: 13, method: 'tools/call', params: { name: 'read_file_content', arguments: { path: 'reports/old.doc' } } }), env)
    assert.match((await unsupported.json()).result.content[0].text, /not supported/i)
    const tooLarge = await mcpWorker.fetch(rpcRequest({ jsonrpc: '2.0', id: 14, method: 'tools/call', params: { name: 'read_file_content', arguments: { path: 'reports/large.pdf' } } }), env)
    assert.match((await tooLarge.json()).result.content[0].text, /larger than 500 MiB/i)
    assert.equal(dockCalls, 1)
  })
})

test('read_file_content reports a missing HMAC configuration before requesting parser Workers', async () => {
  const { env } = makeEnv()
  delete env.SHARD_HMAC_SECRET
  const bytes = makePdf(['No parser'])
  await withMockFetch(dockFetch(bytes), async () => {
    const response = await mcpWorker.fetch(rpcRequest({ jsonrpc: '2.0', id: 19, method: 'tools/call', params: { name: 'read_file_content', arguments: { path: 'reports/no-secret.pdf' } } }), env)
    assert.equal((await response.json()).result.isError, true)
  })
})

test('per-IP quota exhaustion returns HTTP 429 and Retry-After', async () => {
  const { env } = makeEnv({ allowed: false, reason: 'ip-daily' })
  const response = await mcpWorker.fetch(rpcRequest({ jsonrpc: '2.0', id: 6, method: 'ping' }), env)
  const body = await response.json()
  assert.equal(response.status, 429)
  assert.equal(response.headers.get('Retry-After'), '3600')
  assert.equal(body.error.code, -32029)
})

test('notifications are accepted without a JSON response body', async () => {
  const { env } = makeEnv()
  const response = await mcpWorker.fetch(rpcRequest({ jsonrpc: '2.0', method: 'notifications/initialized' }), env)
  assert.equal(response.status, 202)
  assert.equal(await response.text(), '')
})

test('unapproved browser origins are rejected', async () => {
  const { env, consumed } = makeEnv()
  const response = await mcpWorker.fetch(rpcRequest({ jsonrpc: '2.0', id: 7, method: 'ping' }, { Origin: 'https://example.net' }), env)
  assert.equal(response.status, 403)
  assert.equal(consumed(), 0)
})

test('missing or invalid bearer token returns HTTP 401 with OAuth resource metadata', async () => {
  const { env } = makeEnv()
  const missing = await mcpWorker.fetch(
    new Request('https://dock.boomdee.dpdns.org/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    }),
    env
  )
  assert.equal(missing.status, 401)
  assert.match(missing.headers.get('WWW-Authenticate') || '', /oauth-protected-resource\/mcp/)

  const invalid = await mcpWorker.fetch(
    rpcRequest({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Authorization: 'Bearer invalid-token' }),
    env
  )
  assert.equal(invalid.status, 401)
  assert.match(invalid.headers.get('WWW-Authenticate') || '', /error="invalid_token"/)
})

test('quota backend failure fails closed with HTTP 503', async () => {
  const { env } = makeEnv()
  delete env.MCP_QUOTA
  const response = await mcpWorker.fetch(rpcRequest({ jsonrpc: '2.0', id: 8, method: 'ping' }), env)
  assert.equal(response.status, 503)
})

test('signed owner file links require owner bearer or owner session cookie', async () => {
  const ownerBearer = 'dock-test-owner-token-0123456789abcdef'
  const publicBearer = 'dock-test-public-token-0123456789abcdef'
  const tokenHashes = new Map()
  async function hashToken(value) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  }
  tokenHashes.set(await hashToken(ownerBearer), {
    valid: true, role: 'owner', scope: 'dock:owner dock:public', githubId: '102970970', githubLogin: 'BOOMDEE',
  })
  tokenHashes.set(await hashToken(publicBearer), { valid: true, role: 'anonymous', scope: 'dock:public' })
  const content = new TextEncoder().encode('owner-only bytes')
  const rootPrefix = 'test-root/'
  const fileKey = `${rootPrefix}private/secret.txt`
  const bucket = {
    async get(key) {
      if (key === `${rootPrefix}folder.yaml`) return null
      if (key !== fileKey) return null
      return { key, size: content.length, body: new Response(content).body, httpEtag: '"file-etag"', arrayBuffer: async () => content.slice().buffer }
    },
    async head(key) {
      if (key !== fileKey) return null
      return { key, size: content.length, httpEtag: '"file-etag"' }
    },
    async list() { return { objects: [], delimitedPrefixes: [], truncated: false } },
  }
  const env = {
    DOCK_BUCKET: bucket,
    DOCK_ROOT_PREFIX: rootPrefix,
    DOCK_SESSION_SECRET: fileSessionSecret,
    OWNER_GITHUB_ID: '102970970',
    OWNER_GITHUB_LOGIN: 'BOOMDEE',
    MCP_AUTH: {
      idFromName: () => 'auth',
      get: () => ({
        async fetch(_url, init) {
          const body = JSON.parse(init.body)
          return new Response(JSON.stringify(tokenHashes.get(body.tokenHash) || { valid: false }), { status: 200 })
        },
      }),
    },
  }
  const signedToken = await signFileDownloadToken('private/secret.txt', env)
  const fileUrl = `https://dock.boomdee.dpdns.org/mcp/file?token=${encodeURIComponent(signedToken)}`
  async function fetchFile(headers = {}, currentEnv = env) {
    return mcpWorker.fetch(new Request(fileUrl, { headers }), currentEnv)
  }
  assert.equal((await fetchFile()).status, 403, 'a valid signed URL alone must not authorize access')
  const bearerResponse = await fetchFile({ Authorization: `Bearer ${ownerBearer}` })
  assert.equal(bearerResponse.status, 200)
  assert.equal(await bearerResponse.text(), 'owner-only bytes')

  const ownerCookieHeader = await signOwnerSessionCookie({ id: '102970970', login: 'BOOMDEE' }, env)
  const ownerCookie = ownerCookieHeader.split(';')[0]
  const cookieResponse = await fetchFile({ Cookie: ownerCookie })
  assert.equal(cookieResponse.status, 200)
  assert.equal(await cookieResponse.text(), 'owner-only bytes')

  assert.equal((await fetchFile({ Authorization: `Bearer ${publicBearer}` })).status, 403, 'public-scope bearer is not an owner credential')
  const wrongUserCookie = (await signOwnerSessionCookie({ id: '123456789', login: 'BOOMDEE' }, env)).split(';')[0]
  assert.equal((await fetchFile({ Cookie: wrongUserCookie })).status, 403)

  const now = Math.floor(Date.now() / 1000)
  const expiredPayload = Buffer.from(JSON.stringify({ sub: '102970970', login: 'BOOMDEE', role: 'owner', iat: now - 120, exp: now - 1 })).toString('base64url')
  const expiredSignature = createHmac('sha256', fileSessionSecret).update(expiredPayload, 'utf8').digest('base64url')
  assert.equal((await fetchFile({ Cookie: `${OWNER_SESSION_COOKIE_NAME}=${expiredPayload}.${expiredSignature}` })).status, 403)

  const missingAuthServiceEnv = { ...env }
  delete missingAuthServiceEnv.MCP_AUTH
  const unavailable = await fetchFile({ Authorization: `Bearer ${ownerBearer}` }, missingAuthServiceEnv)
  assert.equal(unavailable.status, 503, 'missing OAuth auth service must fail closed for Bearer authentication')
})
