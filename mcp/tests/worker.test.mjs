import test from 'node:test'
import assert from 'node:assert/strict'
import { deflateRawSync, deflateSync } from 'node:zlib'
import mcpWorker from '../worker.mjs'
import { parseDocumentContent } from '../document-parsers.mjs'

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

function makePdf(text) {
  const encoder = new TextEncoder()
  const stream = Buffer.isBuffer(text) ? text : encoder.encode(`BT /F1 12 Tf (${text}) Tj ET`)
  const streamBytes = deflateSync(stream)
  const header = encoder.encode(`%PDF-1.4\n1 0 obj\n<< /Length ${streamBytes.length} /Filter /FlateDecode >>\nstream\n`)
  const footer = encoder.encode('\nendstream\nendobj\n%%EOF')
  const bytes = new Uint8Array(header.length + streamBytes.length + footer.length)
  bytes.set(header)
  bytes.set(streamBytes, header.length)
  bytes.set(footer, header.length + streamBytes.length)
  return bytes
}

function parserService(extensions) {
  return {
    async fetch(request) {
      const extension = request.headers.get('X-Dock-Document-Type')
      if (!extensions.includes(extension)) return new Response(JSON.stringify({ error: 'document-parse-failed' }), { status: 400, headers: { 'Content-Type': 'application/json' } })
      try {
        const bytes = new Uint8Array(await request.arrayBuffer())
        const result = await parseDocumentContent(extension, bytes)
        return new Response(JSON.stringify(result), { headers: { 'Content-Type': 'application/json' } })
      } catch (error) {
        return new Response(JSON.stringify({ error: error?.message || 'document-parse-failed' }), { status: 422, headers: { 'Content-Type': 'application/json' } })
      }
    },
  }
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
  return {
    env: {
      MCP_QUOTA: { idFromName: () => 'global', get: () => quotaStub },
      PDF_PARSER: parserService(['pdf']),
      WORD_PARSER: parserService(['docx', 'docm']),
      SLIDES_PARSER: parserService(['pptx', 'pptm']),
      SHEETS_PARSER: parserService(['xlsx', 'xlsm']),
    },
    consumed: () => consumed,
    lastCost: () => lastCost,
  }
}

function rpcRequest(message, headers = {}) {
  return new Request('https://dock.boomdee.dpdns.org/mcp', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...headers,
    },
    body: JSON.stringify(message),
  })
}

async function withMockFetch(mock, callback) {
  const previous = globalThis.fetch
  globalThis.fetch = mock
  try {
    await callback()
  } finally {
    globalThis.fetch = previous
  }
}

test('initialize advertises a read-only Dock MCP server', async () => {
  const { env } = makeEnv()
  const response = await mcpWorker.fetch(rpcRequest({
    jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
  }), env)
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
  const body = await response.json()
  assert.equal(response.status, 200)
  assert.deepEqual(body.result.tools.map(tool => tool.name), [
    'browse_directory', 'search_files', 'get_file_info', 'get_download_link', 'read_text_file', 'read_file_content',
  ])
})

test('2026 protocol requests validate protocol and method headers', async () => {
  const { env } = makeEnv()
  const params = { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } }
  const valid = await mcpWorker.fetch(rpcRequest({ jsonrpc: '2.0', id: 3, method: 'ping', params }, {
    'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'ping',
  }), env)
  assert.equal(valid.status, 200)

  const invalid = await mcpWorker.fetch(rpcRequest({ jsonrpc: '2.0', id: 4, method: 'ping', params }, {
    'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'tools/list',
  }), env)
  assert.equal(invalid.status, 400)
  assert.equal((await invalid.json()).error.code, -32020)

  const missing = await mcpWorker.fetch(rpcRequest({ jsonrpc: '2.0', id: 5, method: 'ping', params }), env)
  assert.equal(missing.status, 400)
  assert.equal((await missing.json()).error.code, -32020)
})

test('browse_directory strips storage keys and returns Dock download URLs', async () => {
  const { env } = makeEnv()
  await withMockFetch(async input => {
    const url = new URL(input)
    assert.equal(url.pathname, '/api/r2/')
    assert.equal(url.searchParams.get('prefix'), 'docs')
    return new Response(JSON.stringify({
      prefix: 'docs',
      items: [
        { type: 'folder', name: 'guide', prefix: 'docs/guide' },
        { type: 'file', key: 'private-root/docs/readme.md', name: 'readme.md', size: 12, lastModified: '2025-01-01T00:00:00.000Z' },
      ],
      nextCursor: null,
    }), { headers: { 'Content-Type': 'application/json' } })
  }, async () => {
    const response = await mcpWorker.fetch(rpcRequest({
      jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'browse_directory', arguments: { prefix: 'docs' } },
    }), env)
    const body = await response.json()
    const result = JSON.parse(body.result.content[0].text)
    assert.equal(result.items[1].path, 'docs/readme.md')
    assert.equal(result.items[1].downloadUrl, 'https://dock.boomdee.dpdns.org/api/raw/?path=%2Fdocs%2Freadme.md&download=1')
    assert.equal('key' in result.items[1], false)
  })
})

test('path traversal and password files are rejected before Dock is queried', async () => {
  const { env } = makeEnv()
  await withMockFetch(async () => { throw new Error('Dock must not be called for an invalid path') }, async () => {
    const response = await mcpWorker.fetch(rpcRequest({
      jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'get_file_info', arguments: { path: '../secret.txt' } },
    }), env)
    const body = await response.json()
    assert.equal(body.result.isError, true)
    assert.match(body.result.content[0].text, /not available/i)
  })

  await withMockFetch(async () => { throw new Error('Dock must not be called for a password file') }, async () => {
    const response = await mcpWorker.fetch(rpcRequest({
      jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'read_text_file', arguments: { path: 'folder/.password' } },
    }), env)
    const body = await response.json()
    assert.equal(body.result.isError, true)
  })
})

test('get_file_info queries Dock with the relative path', async () => {
  const { env } = makeEnv()
  await withMockFetch(async input => {
    const url = new URL(input)
    assert.equal(url.pathname, '/api/')
    assert.equal(url.searchParams.get('path'), 'docs/readme.md')
    return new Response(JSON.stringify({ file: {
      id: 'docs/readme.md', name: 'readme.md', size: 42, lastModifiedDateTime: '2025-01-01T00:00:00.000Z',
    } }), { headers: { 'Content-Type': 'application/json' } })
  }, async () => {
    const response = await mcpWorker.fetch(rpcRequest({
      jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'get_file_info', arguments: { path: 'docs/readme.md' } },
    }), env)
    const result = JSON.parse((await response.json()).result.content[0].text)
    assert.equal(result.path, 'docs/readme.md')
    assert.equal(result.size, 42)
    assert.match(result.downloadUrl, /\/api\/raw\//)
  })
})

test('search returns public relative paths and charges 10 units', async () => {
  const { env, lastCost } = makeEnv()
  await withMockFetch(async input => {
    const url = new URL(input)
    assert.equal(url.pathname, '/api/search/')
    assert.equal(url.searchParams.get('q'), 'spec')
    return new Response(JSON.stringify([{ id: 'docs/spec.md', name: 'spec.md', size: 77, lastModifiedDateTime: '2025-01-01T00:00:00.000Z' }]), {
      headers: { 'Content-Type': 'application/json' },
    })
  }, async () => {
    const response = await mcpWorker.fetch(rpcRequest({
      jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'search_files', arguments: { query: 'spec' } },
    }), env)
    const result = JSON.parse((await response.json()).result.content[0].text)
    assert.equal(result.results[0].path, 'docs/spec.md')
    assert.equal(result.results[0].size, 77)
    assert.equal(lastCost(), 10)
  })
})

test('read_text_file uses Dock raw endpoint and charges 5 units', async () => {
  const { env, lastCost } = makeEnv()
  await withMockFetch(async (input, init) => {
    const url = new URL(input)
    assert.equal(url.pathname, '/api/raw/')
    assert.equal(url.searchParams.get('path'), '/docs/note.txt')
    if (init.method === 'HEAD') return new Response(null, { status: 200, headers: { 'Content-Length': '5' } })
    return new Response('hello', { status: 200, headers: { 'Content-Type': 'text/plain' } })
  }, async () => {
    const response = await mcpWorker.fetch(rpcRequest({
      jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'read_text_file', arguments: { path: 'docs/note.txt' } },
    }), env)
    const result = JSON.parse((await response.json()).result.content[0].text)
    assert.equal(result.content, 'hello')
    assert.equal(result.sizeBytes, 5)
    assert.equal(lastCost(), 5)
  })
})

test('read_file_content extracts text from PDF and charges 10 units', async () => {
  const { env, lastCost } = makeEnv()
  const bytes = makePdf('Hello PDF')
  await withMockFetch(async (_input, init) => init.method === 'HEAD'
    ? new Response(null, { status: 200, headers: { 'Content-Length': String(bytes.length) } })
    : new Response(bytes), async () => {
    const response = await mcpWorker.fetch(rpcRequest({
      jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'read_file_content', arguments: { path: 'reports/sample.pdf' } },
    }), env)
    const body = await response.json()
    const result = JSON.parse(body.result.content[0].text)
    assert.equal(result.content.trim(), 'Hello PDF')
    assert.equal(result.fileType, 'pdf')
    assert.equal(result.sizeBytes, bytes.length)
    assert.equal(lastCost(), 10)
  })
})

test('read_file_content preserves WinAnsi C1 bytes while decoding PDF text', async () => {
  const { env } = makeEnv()
  const stream = Buffer.concat([Buffer.from('BT /F1 12 Tf (', 'ascii'), Buffer.from([0x80]), Buffer.from(') Tj ET', 'ascii')])
  const bytes = makePdf(stream)
  await withMockFetch(async (_input, init) => init.method === 'HEAD'
    ? new Response(null, { status: 200, headers: { 'Content-Length': String(bytes.length) } })
    : new Response(bytes), async () => {
    const response = await mcpWorker.fetch(rpcRequest({
      jsonrpc: '2.0', id: 18, method: 'tools/call', params: { name: 'read_file_content', arguments: { path: 'reports/winansi.pdf' } },
    }), env)
    const result = JSON.parse((await response.json()).result.content[0].text)
    assert.equal(result.content.trim(), '€')
  })
})

test('read_file_content also returns allowlisted TXT content', async () => {
  const { env, lastCost } = makeEnv()
  await withMockFetch(async (_input, init) => init.method === 'HEAD'
    ? new Response(null, { status: 200, headers: { 'Content-Length': '7' } })
    : new Response('note 42'), async () => {
    const response = await mcpWorker.fetch(rpcRequest({
      jsonrpc: '2.0', id: 16, method: 'tools/call', params: { name: 'read_file_content', arguments: { path: 'notes/today.txt' } },
    }), env)
    const result = JSON.parse((await response.json()).result.content[0].text)
    assert.equal(result.content, 'note 42')
    assert.equal(result.fileType, 'txt')
    assert.equal(lastCost(), 10)
  })
})

test('read_file_content extracts DOCX paragraphs and tabs', async () => {
  const { env } = makeEnv()
  const bytes = makeZip({ 'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>Hello &amp; world</w:t></w:r><w:r><w:tab/><w:t>again</w:t></w:r></w:p><w:p><w:r><w:t>second</w:t></w:r></w:p></w:body></w:document>' })
  await withMockFetch(async (_input, init) => init.method === 'HEAD'
    ? new Response(null, { status: 200, headers: { 'Content-Length': String(bytes.length) } })
    : new Response(bytes), async () => {
    const response = await mcpWorker.fetch(rpcRequest({
      jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'read_file_content', arguments: { path: 'reports/notes.docx' } },
    }), env)
    const result = JSON.parse((await response.json()).result.content[0].text)
    assert.equal(result.content, 'Hello & world\tagain\nsecond')
    assert.equal(result.fileType, 'docx')
  })
})

test('read_file_content caps extracted document text and marks truncation', async () => {
  const { env } = makeEnv()
  const text = 'R'.repeat(128 * 1024 + 42)
  const bytes = makeZip({ 'word/document.xml': `<w:document><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>` })
  await withMockFetch(async (_input, init) => init.method === 'HEAD'
    ? new Response(null, { status: 200, headers: { 'Content-Length': String(bytes.length) } })
    : new Response(bytes), async () => {
    const response = await mcpWorker.fetch(rpcRequest({
      jsonrpc: '2.0', id: 17, method: 'tools/call', params: { name: 'read_file_content', arguments: { path: 'reports/long.docx' } },
    }), env)
    const result = JSON.parse((await response.json()).result.content[0].text)
    assert.equal(result.content.length, 128 * 1024)
    assert.equal(result.truncated, true)
  })
})

test('read_file_content extracts PPTX slides in slide order', async () => {
  const { env } = makeEnv()
  const bytes = makeZip({
    'ppt/slides/slide2.xml': '<p:sld><p:sp><a:p><a:r><a:t>Second</a:t></a:r></a:p></p:sp></p:sld>',
    'ppt/slides/slide1.xml': '<p:sld><p:sp><a:p><a:r><a:t>First</a:t></a:r></a:p></p:sp></p:sld>',
  })
  await withMockFetch(async (_input, init) => init.method === 'HEAD'
    ? new Response(null, { status: 200, headers: { 'Content-Length': String(bytes.length) } })
    : new Response(bytes), async () => {
    const response = await mcpWorker.fetch(rpcRequest({
      jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'read_file_content', arguments: { path: 'slides/brief.pptx' } },
    }), env)
    const result = JSON.parse((await response.json()).result.content[0].text)
    assert.match(result.content, /Slide 1\nFirst[\s\S]*Slide 2\nSecond/)
  })
})

test('read_file_content extracts XLSX shared and inline cell values', async () => {
  const { env } = makeEnv()
  const bytes = makeZip({
    'xl/sharedStrings.xml': '<sst><si><t>Name</t></si><si><t>Value</t></si></sst>',
    'xl/workbook.xml': '<workbook xmlns:r="r"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Tea</t></is></c><c r="B2"><v>3</v></c></row></sheetData></worksheet>',
  })
  await withMockFetch(async (_input, init) => init.method === 'HEAD'
    ? new Response(null, { status: 200, headers: { 'Content-Length': String(bytes.length) } })
    : new Response(bytes), async () => {
    const response = await mcpWorker.fetch(rpcRequest({
      jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'read_file_content', arguments: { path: 'tables/summary.xlsx' } },
    }), env)
    const result = JSON.parse((await response.json()).result.content[0].text)
    assert.equal(result.content, 'Data\nName\tValue\nTea\t3')
  })
})

test('read_file_content rejects protected paths and unsupported legacy Office formats', async () => {
  const { env } = makeEnv()
  await withMockFetch(async () => { throw new Error('Dock must not be called for blocked paths or unsupported formats') }, async () => {
    const blocked = await mcpWorker.fetch(rpcRequest({
      jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 'read_file_content', arguments: { path: 'private/.password' } },
    }), env)
    assert.equal((await blocked.json()).result.isError, true)
    const unsupported = await mcpWorker.fetch(rpcRequest({
      jsonrpc: '2.0', id: 13, method: 'tools/call', params: { name: 'read_file_content', arguments: { path: 'reports/old.doc' } },
    }), env)
    assert.match((await unsupported.json()).result.content[0].text, /not supported/i)
  })
})

test('read_file_content honors Dock protected-file responses and the 8 MiB source limit', async () => {
  const { env } = makeEnv()
  let getCalled = false
  await withMockFetch(async (_input, init) => {
    if (init.method === 'HEAD') return new Response(null, { status: 404 })
    getCalled = true
    return new Response('should not be fetched')
  }, async () => {
    const response = await mcpWorker.fetch(rpcRequest({
      jsonrpc: '2.0', id: 14, method: 'tools/call', params: { name: 'read_file_content', arguments: { path: 'members/private/report.pdf' } },
    }), env)
    assert.match((await response.json()).result.content[0].text, /Public file not found/i)
    assert.equal(getCalled, false)
  })

  await withMockFetch(async (_input, init) => {
    assert.equal(init.method, 'HEAD')
    return new Response(null, { status: 200, headers: { 'Content-Length': String(8 * 1024 * 1024 + 1) } })
  }, async () => {
    const response = await mcpWorker.fetch(rpcRequest({
      jsonrpc: '2.0', id: 15, method: 'tools/call', params: { name: 'read_file_content', arguments: { path: 'reports/large.docx' } },
    }), env)
    assert.match((await response.json()).result.content[0].text, /larger than 8 MiB/i)
  })
})

test('read_file_content explains when the selected format Worker is not deployed', async () => {
  const { env } = makeEnv()
  delete env.PDF_PARSER
  const bytes = makePdf('Hello PDF')
  await withMockFetch(async (_input, init) => init.method === 'HEAD'
    ? new Response(null, { status: 200, headers: { 'Content-Length': String(bytes.length) } })
    : new Response(bytes), async () => {
    const response = await mcpWorker.fetch(rpcRequest({
      jsonrpc: '2.0', id: 19, method: 'tools/call', params: { name: 'read_file_content', arguments: { path: 'reports/missing-parser.pdf' } },
    }), env)
    const body = await response.json()
    assert.equal(body.result.isError, true)
    assert.match(body.result.content[0].text, /parser Worker.*not deployed/i)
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

test('quota backend failure fails closed with HTTP 503', async () => {
  const response = await mcpWorker.fetch(rpcRequest({ jsonrpc: '2.0', id: 8, method: 'ping' }), {})
  assert.equal(response.status, 503)
})
