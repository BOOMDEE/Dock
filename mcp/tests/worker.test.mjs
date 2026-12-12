import test from 'node:test'
import assert from 'node:assert/strict'
import mcpWorker from '../worker.mjs'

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
    env: { MCP_QUOTA: { idFromName: () => 'global', get: () => quotaStub } },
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
  assert.equal(body.result.serverInfo.name, 'dock-mcp')
  assert.deepEqual(body.result.capabilities, { tools: {} })
})

test('tools/list exposes the read-only tool allowlist', async () => {
  const { env } = makeEnv()
  const response = await mcpWorker.fetch(rpcRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' }), env)
  const body = await response.json()
  assert.equal(response.status, 200)
  assert.deepEqual(body.result.tools.map(tool => tool.name), [
    'browse_directory', 'search_files', 'get_file_info', 'get_download_link', 'read_text_file',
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
