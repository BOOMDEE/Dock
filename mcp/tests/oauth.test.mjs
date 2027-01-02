import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import mcpWorker, { DockMcpAuthDurableObject } from '../worker.mjs'
import { renderConsentHtml, signOwnerSessionCookie, verifyBearerToken, OWNER_SESSION_COOKIE_NAME } from '../oauth.mjs'
import { signFileDownloadToken, verifyFileDownloadToken } from '../r2-owner.mjs'
import { DOCK_ICON_PNG_BASE64 } from '../icon-data.mjs'

const SESSION_SECRET = 'dock-session-test-secret-over-32-bytes-long'
const SHARD_SECRET = 'dock-shard-test-secret-over-32-bytes-long'
const ROOT_PREFIX = '浙江初中八年级上册教材'

function makePdf(text) {
  const encoder = new TextEncoder()
  const stream = `BT /F1 12 Tf 72 720 Td (${text.replace(/[()\\]/g, '\\$&')}) Tj ET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [4 0 R] /Count 1 >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>',
    `<< /Length ${encoder.encode(stream).length} >>\nstream\n${stream}\nendstream`,
  ]
  let source = '%PDF-1.4\n'
  const offsets = [0]
  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(encoder.encode(source).length)
    source += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`
  }
  const xref = encoder.encode(source).length
  source += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let i = 1; i < offsets.length; i += 1) source += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  source += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return encoder.encode(source)
}

function makeSqliteStorage() {
  const db = new DatabaseSync(':memory:')
  return {
    storage: {
      sql: {
        exec(query, ...params) {
          const trimmed = query.trim().toUpperCase()
          const stmt = db.prepare(query)
          if (trimmed.startsWith('SELECT')) {
            const rows = stmt.all(...params)
            return { toArray: () => rows }
          }
          stmt.run(...params)
          return { toArray: () => [] }
        },
      },
    },
  }
}

function makeMockBucket(entries) {
  const map = new Map()
  for (const [key, raw] of Object.entries(entries)) {
    const bytes = raw instanceof Uint8Array ? raw : new TextEncoder().encode(String(raw))
    map.set(key, {
      key,
      bytes,
      size: bytes.byteLength,
      etag: `"etag-${bytes.byteLength}"`,
      httpEtag: `"etag-${bytes.byteLength}"`,
      uploaded: new Date('2027-01-02T01:00:00.000Z'),
    })
  }

  function makeR2Object(item, range) {
    if (!item) return null
    const sliced = range
      ? item.bytes.slice(range.offset, range.offset + range.length)
      : item.bytes
    return {
      key: item.key,
      size: item.size,
      etag: item.etag,
      httpEtag: item.httpEtag,
      uploaded: item.uploaded,
      body: new Response(sliced).body,
      async arrayBuffer() {
        return sliced.slice().buffer
      },
      async text() {
        return new TextDecoder().decode(sliced)
      },
      writeHttpMetadata() {},
    }
  }

  return {
    async list({ prefix = '', delimiter = '' } = {}) {
      const objects = []
      const delimited = new Set()
      for (const item of map.values()) {
        if (!item.key.startsWith(prefix)) continue
        const rest = item.key.slice(prefix.length)
        if (delimiter) {
          const idx = rest.indexOf(delimiter)
          if (idx >= 0) {
            delimited.add(prefix + rest.slice(0, idx + delimiter.length))
            continue
          }
        }
        objects.push({
          key: item.key,
          size: item.size,
          etag: item.etag,
          httpEtag: item.httpEtag,
          uploaded: item.uploaded,
        })
      }
      return {
        objects,
        delimitedPrefixes: Array.from(delimited).sort(),
        truncated: false,
      }
    },
    async head(key) {
      const item = map.get(key)
      if (!item) return null
      return {
        key: item.key,
        size: item.size,
        etag: item.etag,
        httpEtag: item.httpEtag,
        uploaded: item.uploaded,
      }
    },
    async get(key, options = {}) {
      const item = map.get(key)
      if (!item) return null
      return makeR2Object(item, options.range)
    },
  }
}

function makeOAuthEnv(bucketEntries = {}) {
  const authDo = new DockMcpAuthDurableObject(makeSqliteStorage())
  const quotaStub = {
    async fetch() {
      return new Response(JSON.stringify({ allowed: true, rateRemaining: 29, ipUnitsRemaining: 499 }), { status: 200 })
    },
  }
  return {
    MCP_AUTH: {
      idFromName: () => 'auth',
      get: () => ({ fetch: (url, init) => authDo.fetch(new Request(url, init)) }),
    },
    MCP_QUOTA: {
      idFromName: () => 'quota',
      get: () => quotaStub,
    },
    DOCK_BUCKET: makeMockBucket(bucketEntries),
    DOCK_ROOT_PREFIX: ROOT_PREFIX,
    OWNER_GITHUB_LOGIN: 'BOOMDEE',
    OWNER_GITHUB_ID: '102970970',
    GITHUB_OAUTH_CLIENT_ID: 'gh-test-client-id',
    GITHUB_OAUTH_CLIENT_SECRET: 'gh-test-client-secret',
    DOCK_SESSION_SECRET: SESSION_SECRET,
    SHARD_HMAC_SECRET: SHARD_SECRET,
  }
}

async function pkcePair(verifier = 'dock-pkce-verifier-0123456789abcdefghijklmnopqrstuvwxyz') {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '')
  return { verifier, challenge }
}

function extractHidden(html, name) {
  const match = html.match(new RegExp(`name="${name}" value="([^"]+)"`))
  assert.ok(match, `expected hidden input ${name}`)
  return match[1]
}

function extractCookieValue(headers, name) {
  const setCookies = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [headers.get('Set-Cookie')].filter(Boolean)
  for (const header of setCookies) {
    const match = header.match(new RegExp(`^${name}=([^;]+)`))
    if (match) return match[1]
  }
  return null
}

async function withMockFetch(mock, callback) {
  const prev = globalThis.fetch
  globalThis.fetch = mock
  try {
    await callback()
  } finally {
    globalThis.fetch = prev
  }
}

test('OAuth discovery metadata and icon endpoint respond cleanly', async () => {
  const env = makeOAuthEnv()
  const prm = await mcpWorker.fetch(new Request('https://dock.boomdee.dpdns.org/.well-known/oauth-protected-resource/mcp'), env)
  assert.equal(prm.status, 200)
  const prmJson = await prm.json()
  assert.equal(prmJson.resource, 'https://dock.boomdee.dpdns.org/mcp')
  assert.deepEqual(prmJson.authorization_servers, ['https://dock.boomdee.dpdns.org/mcp/oauth'])

  const asm = await mcpWorker.fetch(new Request('https://dock.boomdee.dpdns.org/.well-known/oauth-authorization-server'), env)
  assert.equal(asm.status, 200)
  const asmJson = await asm.json()
  assert.equal(asmJson.authorization_endpoint, 'https://dock.boomdee.dpdns.org/mcp/oauth/authorize')
  assert.equal(asmJson.token_endpoint, 'https://dock.boomdee.dpdns.org/mcp/oauth/token')
  assert.equal(asmJson.registration_endpoint, 'https://dock.boomdee.dpdns.org/mcp/oauth/register')

  const icon = await mcpWorker.fetch(new Request('https://dock.boomdee.dpdns.org/mcp/assets/icon.png'), env)
  assert.equal(icon.status, 200)
  assert.equal(icon.headers.get('Content-Type'), 'image/png')
  const iconBytes = new Uint8Array(await icon.arrayBuffer())
  assert.equal(iconBytes[0], 0x89)
  assert.equal(iconBytes[1], 0x50)
})

test('DCR rejects invalid redirect URIs and registers valid clients', async () => {
  const env = makeOAuthEnv()
  const bad = await mcpWorker.fetch(
    new Request('https://dock.boomdee.dpdns.org/mcp/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_name: 'Bad', redirect_uris: ['http://evil.example/cb'] }),
    }),
    env
  )
  assert.equal(bad.status, 400)

  const ok = await mcpWorker.fetch(
    new Request('https://dock.boomdee.dpdns.org/mcp/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_name: 'Cue App', redirect_uris: ['http://127.0.0.1:4321/callback'] }),
    }),
    env
  )
  assert.equal(ok.status, 201)
  const client = await ok.json()
  assert.match(client.client_id, /^dock_/)
  assert.equal(client.client_name, 'Cue App')
})

test('Consent page displays both exact options and embedded Dock icon', () => {
  const html = renderConsentHtml({
    requestId: 'req-123',
    csrfToken: 'csrf-456',
    clientName: 'Cue App',
    redirectUri: 'https://cue.example/callback',
    ownerLogin: 'BOOMDEE',
  })
  assert.ok(html.includes('在不使用OAuth的情况下继续'))
  assert.ok(html.includes('使用GitHub继续'))
  assert.ok(html.includes(DOCK_ICON_PNG_BASE64.slice(0, 64)))
  assert.ok(html.includes('@BOOMDEE'))
  assert.ok(html.includes('可读取公开文件及受 <code>folder.yaml</code> 保护的私有目录。'))
  const publicOnlyHtml = renderConsentHtml({
    requestId: 'req-public', csrfToken: 'csrf-public', clientName: 'Public App',
    redirectUri: 'https://cue.example/callback', ownerLogin: 'BOOMDEE', scope: 'dock:public',
  })
  assert.ok(publicOnlyHtml.includes('本次仅请求公开文件访问权限，不会授予读取受保护目录的权限。'))
  assert.ok(!publicOnlyHtml.includes('可读取公开文件及受 <code>folder.yaml</code> 保护的私有目录。'))
})

test('Anonymous choice issues public token, rotates refresh token, and revokes cleanly', async () => {
  const env = makeOAuthEnv()
  const regRes = await mcpWorker.fetch(
    new Request('https://dock.boomdee.dpdns.org/mcp/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_name: 'Test Client', redirect_uris: ['http://127.0.0.1:9999/cb'] }),
    }),
    env
  )
  const { client_id: clientId } = await regRes.json()
  const { verifier, challenge } = await pkcePair()

  const authUrl = new URL('https://dock.boomdee.dpdns.org/mcp/oauth/authorize')
  authUrl.searchParams.set('response_type', 'code')
  authUrl.searchParams.set('client_id', clientId)
  authUrl.searchParams.set('redirect_uri', 'http://127.0.0.1:9999/cb')
  authUrl.searchParams.set('state', 'st-1')
  authUrl.searchParams.set('code_challenge', challenge)
  authUrl.searchParams.set('code_challenge_method', 'S256')

  const authRes = await mcpWorker.fetch(new Request(authUrl.toString()), env)
  assert.equal(authRes.status, 200)
  const html = await authRes.text()
  assert.ok(html.includes('在不使用OAuth的情况下继续'))
  assert.ok(html.includes('使用GitHub继续'))
  const requestId = extractHidden(html, 'request_id')
  const csrf = extractHidden(html, 'csrf')
  const csrfCookie = extractCookieValue(authRes.headers, 'dock_mcp_oauth_csrf')
  assert.equal(csrf, csrfCookie)

  const choiceRes = await mcpWorker.fetch(
    new Request('https://dock.boomdee.dpdns.org/mcp/oauth/choice', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Cookie: `dock_mcp_oauth_csrf=${csrfCookie}`,
      },
      body: new URLSearchParams({ request_id: requestId, csrf, action: 'anonymous' }),
    }),
    env
  )
  assert.equal(choiceRes.status, 302)
  const cbUrl = new URL(choiceRes.headers.get('Location'))
  assert.equal(cbUrl.searchParams.get('state'), 'st-1')
  const code = cbUrl.searchParams.get('code')
  assert.ok(code)

  // Wrong PKCE verifier must fail
  const badToken = await mcpWorker.fetch(
    new Request('https://dock.boomdee.dpdns.org/mcp/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: 'wrong-code',
        client_id: clientId,
        redirect_uri: 'http://127.0.0.1:9999/cb',
        code_verifier: verifier,
      }),
    }),
    env
  )
  assert.equal(badToken.status, 400)

  const tokenRes = await mcpWorker.fetch(
    new Request('https://dock.boomdee.dpdns.org/mcp/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id: clientId,
        redirect_uri: 'http://127.0.0.1:9999/cb',
        code_verifier: verifier,
      }),
    }),
    env
  )
  assert.equal(tokenRes.status, 200)
  const tokens = await tokenRes.json()
  assert.equal(tokens.scope, 'dock:public')

  // Anonymous token hits public Dock API (not R2 owner path)
  await withMockFetch(async input => {
    const url = new URL(input)
    assert.equal(url.pathname, '/api/r2/')
    return new Response(JSON.stringify({ prefix: '', items: [{ type: 'file', name: 'public.pdf', size: 10 }], nextCursor: null }), {
      headers: { 'Content-Type': 'application/json' },
    })
  }, async () => {
    const browseRes = await mcpWorker.fetch(
      new Request('https://dock.boomdee.dpdns.org/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens.access_token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'browse_directory', arguments: { prefix: '' } } }),
      }),
      env
    )
    const body = await browseRes.json()
    const payload = JSON.parse(body.result.content[0].text)
    assert.equal(payload.items[0].name, 'public.pdf')
  })

  // Refresh rotates old refresh token
  const refreshRes = await mcpWorker.fetch(
    new Request('https://dock.boomdee.dpdns.org/mcp/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: tokens.refresh_token,
        client_id: clientId,
      }),
    }),
    env
  )
  assert.equal(refreshRes.status, 200)
  const rotated = await refreshRes.json()
  assert.notEqual(rotated.refresh_token, tokens.refresh_token)

  const reuseOld = await mcpWorker.fetch(
    new Request('https://dock.boomdee.dpdns.org/mcp/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: tokens.refresh_token,
        client_id: clientId,
      }),
    }),
    env
  )
  assert.equal(reuseOld.status, 400)

  // Revoke invalidates access token immediately
  await mcpWorker.fetch(
    new Request('https://dock.boomdee.dpdns.org/mcp/oauth/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: rotated.access_token }),
    }),
    env
  )
  const afterRevoke = await mcpWorker.fetch(
    new Request('https://dock.boomdee.dpdns.org/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${rotated.access_token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }),
    }),
    env
  )
  assert.equal(afterRevoke.status, 401)
})

test('GitHub OAuth rejects non-owner and grants BOOMDEE full R2 owner access + signed downloads', async () => {
  const pdfBytes = makePdf('History Unit 1')
  const env = makeOAuthEnv({
    [`${ROOT_PREFIX}/folder.yaml`]: `access:\n  "八上电子教材/学校资料": owner\nfiles:\n  "历史.pdf": 八上电子教材\n`,
    [`${ROOT_PREFIX}/历史.pdf`]: makePdf('Public History'),
    [`${ROOT_PREFIX}/八上电子教材/学校资料/八上历史/提纲.pdf`]: pdfBytes,
    [`${ROOT_PREFIX}/八上电子教材/学校资料/八上历史/说明.txt`]: 'owner-only note',
  })

  const regRes = await mcpWorker.fetch(
    new Request('https://dock.boomdee.dpdns.org/mcp/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_name: 'Owner Client', redirect_uris: ['https://client.example/callback'] }),
    }),
    env
  )
  const { client_id: clientId } = await regRes.json()
  const { verifier, challenge } = await pkcePair('owner-verifier-0123456789abcdefghijklmnopqrstuvwxyz')

  async function startGithubFlow() {
    const authUrl = new URL('https://dock.boomdee.dpdns.org/mcp/oauth/authorize')
    authUrl.searchParams.set('response_type', 'code')
    authUrl.searchParams.set('client_id', clientId)
    authUrl.searchParams.set('redirect_uri', 'https://client.example/callback')
    authUrl.searchParams.set('state', 'gh-state')
    authUrl.searchParams.set('code_challenge', challenge)
    authUrl.searchParams.set('code_challenge_method', 'S256')
    const authRes = await mcpWorker.fetch(new Request(authUrl.toString()), env)
    const html = await authRes.text()
    const requestId = extractHidden(html, 'request_id')
    const csrf = extractHidden(html, 'csrf')
    const csrfCookie = extractCookieValue(authRes.headers, 'dock_mcp_oauth_csrf')
    const choiceRes = await mcpWorker.fetch(
      new Request('https://dock.boomdee.dpdns.org/mcp/oauth/choice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: `dock_mcp_oauth_csrf=${csrfCookie}` },
        body: new URLSearchParams({ request_id: requestId, csrf, action: 'github' }),
      }),
      env
    )
    assert.equal(choiceRes.status, 302)
    const ghUrl = new URL(choiceRes.headers.get('Location'))
    assert.equal(ghUrl.hostname, 'github.com')
    return { ghState: ghUrl.searchParams.get('state'), csrfCookie }
  }

  // 1) Non-owner is rejected with 403
  const stranger = await startGithubFlow()
  await withMockFetch(async input => {
    const url = new URL(input)
    if (url.hostname === 'github.com') return new Response(JSON.stringify({ access_token: 'gho_stranger' }), { headers: { 'Content-Type': 'application/json' } })
    return new Response(JSON.stringify({ id: 99999, login: 'stranger' }), { headers: { 'Content-Type': 'application/json' } })
  }, async () => {
    const cb = await mcpWorker.fetch(
      new Request(`https://dock.boomdee.dpdns.org/mcp/oauth/github/callback?code=c1&state=${stranger.ghState}`, {
        headers: { Cookie: `dock_mcp_oauth_csrf=${stranger.csrfCookie}` },
      }),
      env
    )
    assert.equal(cb.status, 403)
    const body = await cb.text()
    assert.ok(body.includes('无权访问私有目录'))
    assert.ok(body.includes('在不使用OAuth的情况下继续'))
  })

  // 2) Owner BOOMDEE (102970970) succeeds
  const owner = await startGithubFlow()
  let code = ''
  await withMockFetch(async input => {
    const url = new URL(input)
    if (url.hostname === 'github.com') return new Response(JSON.stringify({ access_token: 'gho_owner' }), { headers: { 'Content-Type': 'application/json' } })
    return new Response(JSON.stringify({ id: 102970970, login: 'BOOMDEE' }), { headers: { 'Content-Type': 'application/json' } })
  }, async () => {
    const cb = await mcpWorker.fetch(
      new Request(`https://dock.boomdee.dpdns.org/mcp/oauth/github/callback?code=c2&state=${owner.ghState}`, {
        headers: { Cookie: `dock_mcp_oauth_csrf=${owner.csrfCookie}` },
      }),
      env
    )
    assert.equal(cb.status, 302)
    code = new URL(cb.headers.get('Location')).searchParams.get('code')
  })

  const tokenRes = await mcpWorker.fetch(
    new Request('https://dock.boomdee.dpdns.org/mcp/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id: clientId,
        redirect_uri: 'https://client.example/callback',
        code_verifier: verifier,
      }),
    }),
    env
  )
  const ownerTokens = await tokenRes.json()
  assert.equal(ownerTokens.scope, 'dock:owner dock:public')

  async function callOwnerTool(name, args) {
    const res = await mcpWorker.fetch(
      new Request('https://dock.boomdee.dpdns.org/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerTokens.access_token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      }),
      env
    )
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.result.isError, undefined, body.result.content[0].text)
    return JSON.parse(body.result.content[0].text)
  }

  const browse = await callOwnerTool('browse_directory', { prefix: '八上电子教材/学校资料/八上历史' })
  assert.ok(browse.items.some(item => item.name === '提纲.pdf'))

  const search = await callOwnerTool('search_files', { query: '提纲' })
  assert.ok(search.results.some(item => item.path === '八上电子教材/学校资料/八上历史/提纲.pdf'))

  const txt = await callOwnerTool('read_text_file', { path: '八上电子教材/学校资料/八上历史/说明.txt' })
  assert.equal(txt.content, 'owner-only note')

  const pdfContent = await callOwnerTool('read_file_content', { path: '八上电子教材/学校资料/八上历史/提纲.pdf' })
  assert.equal(pdfContent.fileType, 'pdf')
  assert.match(pdfContent.content, /History Unit 1/)

  // Protected file download URL is HMAC-signed /mcp/file?token=...
  const dl = await callOwnerTool('get_download_link', { path: '八上电子教材/学校资料/八上历史/提纲.pdf' })
  assert.match(dl.downloadUrl, /^https:\/\/dock\.boomdee\.dpdns\.org\/mcp\/file\?token=/)

  const ownerDownloadHeaders = { Authorization: `Bearer ${ownerTokens.access_token}` }
  const dlRes = await mcpWorker.fetch(new Request(dl.downloadUrl, { headers: ownerDownloadHeaders }), env)
  assert.equal(dlRes.status, 200)
  assert.match(dlRes.headers.get('Cache-Control') || '', /private, no-store/)
  assert.equal((await dlRes.arrayBuffer()).byteLength, pdfBytes.byteLength)

  const rangeRes = await mcpWorker.fetch(new Request(dl.downloadUrl, { headers: { ...ownerDownloadHeaders, Range: 'bytes=0-7' } }), env)
  assert.equal(rangeRes.status, 206)
  assert.equal(await rangeRes.text(), '%PDF-1.4')

  const tamperedUrl = new URL(dl.downloadUrl)
  tamperedUrl.searchParams.set('token', `${tamperedUrl.searchParams.get('token')}x`)
  const tamperedRes = await mcpWorker.fetch(new Request(tamperedUrl.toString(), { headers: ownerDownloadHeaders }), env)
  assert.equal(tamperedRes.status, 403)

  // Public file still uses standard Dock /api/raw link
  const publicDl = await callOwnerTool('get_download_link', { path: '八上电子教材/历史.pdf' })
  assert.match(publicDl.downloadUrl, /^https:\/\/dock\.boomdee\.dpdns\.org\/api\/raw\//)
})

test('signed file tokens reject expired values and web owner session cookie matches Next.js verifier format', async () => {
  const env = makeOAuthEnv()
  const expired = await signFileDownloadToken('secret.pdf', env, -10)
  assert.equal(await verifyFileDownloadToken(expired, env), null)

  const cookieHeader = await signOwnerSessionCookie({ id: 102970970, login: 'BOOMDEE' }, env)
  assert.match(cookieHeader, new RegExp(`^${OWNER_SESSION_COOKIE_NAME}=`))
  assert.match(cookieHeader, /HttpOnly/)
  assert.match(cookieHeader, /Secure/)
  assert.match(cookieHeader, /SameSite=Lax/)

  const token = cookieHeader.split(';')[0].slice(`${OWNER_SESSION_COOKIE_NAME}=`.length)
  const [payloadB64, sigB64] = token.split('.')
  const expectedSig = createHmac('sha256', SESSION_SECRET).update(payloadB64, 'utf8').digest('base64url')
  assert.equal(sigB64, expectedSig)
  const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'))
  assert.equal(parsed.sub, '102970970')
  assert.equal(parsed.login, 'BOOMDEE')
  assert.equal(parsed.role, 'owner')
})

test('canonical resource is bound to authorization and refresh grants; mismatches do not consume grants', async () => {
  const env = makeOAuthEnv()
  const regRes = await mcpWorker.fetch(
    new Request('https://dock.boomdee.dpdns.org/mcp/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_name: 'Audience Client', redirect_uris: ['http://127.0.0.1:4321/callback'] }),
    }),
    env
  )
  const { client_id: clientId } = await regRes.json()
  const redirectUri = 'http://127.0.0.1:4321/callback'
  const { verifier, challenge } = await pkcePair('audience-verifier-0123456789abcdefghijklmnopqrstuvwxyz')

  const wrongResourceUrl = new URL('https://dock.boomdee.dpdns.org/mcp/oauth/authorize')
  wrongResourceUrl.searchParams.set('response_type', 'code')
  wrongResourceUrl.searchParams.set('client_id', clientId)
  wrongResourceUrl.searchParams.set('redirect_uri', redirectUri)
  wrongResourceUrl.searchParams.set('code_challenge', challenge)
  wrongResourceUrl.searchParams.set('code_challenge_method', 'S256')
  wrongResourceUrl.searchParams.set('resource', 'https://attacker.example/mcp')
  const wrongAuthorize = await mcpWorker.fetch(new Request(wrongResourceUrl), env)
  assert.equal(wrongAuthorize.status, 400)

  const authUrl = new URL('https://dock.boomdee.dpdns.org/mcp/oauth/authorize')
  authUrl.searchParams.set('response_type', 'code')
  authUrl.searchParams.set('client_id', clientId)
  authUrl.searchParams.set('redirect_uri', redirectUri)
  authUrl.searchParams.set('scope', 'dock:public')
  authUrl.searchParams.set('resource', 'https://dock.boomdee.dpdns.org/mcp')
  authUrl.searchParams.set('code_challenge', challenge)
  authUrl.searchParams.set('code_challenge_method', 'S256')
  // Omitting resource is allowed for legacy clients and binds to MCP_RESOURCE.
  const authRes = await mcpWorker.fetch(new Request(authUrl), env)
  assert.equal(authRes.status, 200)
  const html = await authRes.text()
  const requestId = extractHidden(html, 'request_id')
  const csrf = extractHidden(html, 'csrf')
  const csrfCookie = extractCookieValue(authRes.headers, 'dock_mcp_oauth_csrf')
  const choiceRes = await mcpWorker.fetch(
    new Request('https://dock.boomdee.dpdns.org/mcp/oauth/choice', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: `dock_mcp_oauth_csrf=${csrfCookie}` },
      body: new URLSearchParams({ request_id: requestId, csrf, action: 'anonymous' }),
    }),
    env
  )
  assert.equal(choiceRes.status, 302)
  const code = new URL(choiceRes.headers.get('Location')).searchParams.get('code')

  async function exchangeCode(overrides = {}) {
    return mcpWorker.fetch(
      new Request('https://dock.boomdee.dpdns.org/mcp/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          client_id: clientId,
          redirect_uri: redirectUri,
          code_verifier: verifier,
          resource: 'https://dock.boomdee.dpdns.org/mcp',
          ...overrides,
        }),
      }),
      env
    )
  }

  const wrongAudienceExchange = await exchangeCode({ resource: 'https://attacker.example/mcp' })
  assert.equal(wrongAudienceExchange.status, 400)
  assert.equal((await wrongAudienceExchange.json()).error, 'invalid_target')
  assert.equal((await exchangeCode({ client_id: 'different-client' })).status, 400)
  assert.equal((await exchangeCode({ redirect_uri: 'http://127.0.0.1:4321/other' })).status, 400)
  assert.equal((await exchangeCode({ code_verifier: 'wrong-verifier-0123456789abcdefghijklmnopqrstuvwxyz' })).status, 400)
  const expandedScope = await exchangeCode({ scope: 'dock:public dock:owner' })
  assert.equal(expandedScope.status, 400)
  assert.equal((await expandedScope.json()).error, 'invalid_scope')

  const tokenRes = await exchangeCode()
  assert.equal(tokenRes.status, 200)
  const tokens = await tokenRes.json()
  assert.equal(tokens.scope, 'dock:public')
  const verified = await verifyBearerToken(new Request('https://dock.boomdee.dpdns.org/mcp', {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  }), env)
  assert.equal(verified.valid, true)
  assert.equal(verified.role, 'anonymous')

  async function refresh(overrides = {}) {
    return mcpWorker.fetch(
      new Request('https://dock.boomdee.dpdns.org/mcp/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: tokens.refresh_token,
          client_id: clientId,
          resource: 'https://dock.boomdee.dpdns.org/mcp',
          ...overrides,
        }),
      }),
      env
    )
  }

  const wrongRefreshAudience = await refresh({ resource: 'https://attacker.example/mcp' })
  assert.equal(wrongRefreshAudience.status, 400)
  assert.equal((await wrongRefreshAudience.json()).error, 'invalid_target')
  assert.equal((await refresh({ client_id: 'different-client' })).status, 400)
  const expandedRefreshScope = await refresh({ scope: 'dock:public dock:owner' })
  assert.equal(expandedRefreshScope.status, 400)
  assert.equal((await expandedRefreshScope.json()).error, 'invalid_scope')
  const rotatedRes = await refresh()
  assert.equal(rotatedRes.status, 200)
  const rotated = await rotatedRes.json()
  assert.notEqual(rotated.refresh_token, tokens.refresh_token)
})

test('a dock:public request never receives owner permission, even after owner GitHub authentication', async () => {
  const env = makeOAuthEnv()
  const regRes = await mcpWorker.fetch(
    new Request('https://dock.boomdee.dpdns.org/mcp/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_name: 'Public Only Client', redirect_uris: ['https://public-client.example/callback'] }),
    }),
    env
  )
  const { client_id: clientId } = await regRes.json()
  const { verifier, challenge } = await pkcePair('public-only-verifier-0123456789abcdefghijklmnopqrstuvwxyz')
  const authUrl = new URL('https://dock.boomdee.dpdns.org/mcp/oauth/authorize')
  authUrl.searchParams.set('response_type', 'code')
  authUrl.searchParams.set('client_id', clientId)
  authUrl.searchParams.set('redirect_uri', 'https://public-client.example/callback')
  authUrl.searchParams.set('scope', 'dock:public')
  authUrl.searchParams.set('code_challenge', challenge)
  authUrl.searchParams.set('code_challenge_method', 'S256')
  const authRes = await mcpWorker.fetch(new Request(authUrl), env)
  const html = await authRes.text()
  assert.ok(html.includes('本次仅请求公开文件访问权限，不会授予读取受保护目录的权限。'))
  assert.ok(!html.includes('可读取公开文件及受 <code>folder.yaml</code> 保护的私有目录。'))
  const requestId = extractHidden(html, 'request_id')
  const csrf = extractHidden(html, 'csrf')
  const csrfCookie = extractCookieValue(authRes.headers, 'dock_mcp_oauth_csrf')
  const choiceRes = await mcpWorker.fetch(
    new Request('https://dock.boomdee.dpdns.org/mcp/oauth/choice', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: `dock_mcp_oauth_csrf=${csrfCookie}` },
      body: new URLSearchParams({ request_id: requestId, csrf, action: 'github' }),
    }),
    env
  )
  const githubUrl = new URL(choiceRes.headers.get('Location'))
  let code = ''
  await withMockFetch(async input => {
    const url = new URL(input)
    if (url.hostname === 'github.com') return new Response(JSON.stringify({ access_token: 'gho_public_scope_owner' }), { headers: { 'Content-Type': 'application/json' } })
    return new Response(JSON.stringify({ id: 102970970, login: 'BOOMDEE' }), { headers: { 'Content-Type': 'application/json' } })
  }, async () => {
    const callback = await mcpWorker.fetch(
      new Request(`https://dock.boomdee.dpdns.org/mcp/oauth/github/callback?code=public-scope-gh-code&state=${githubUrl.searchParams.get('state')}`, {
        headers: { Cookie: `dock_mcp_oauth_csrf=${csrfCookie}` },
      }),
      env
    )
    assert.equal(callback.status, 302)
    code = new URL(callback.headers.get('Location')).searchParams.get('code')
  })

  const tokenRes = await mcpWorker.fetch(
    new Request('https://dock.boomdee.dpdns.org/mcp/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id: clientId,
        redirect_uri: 'https://public-client.example/callback',
        code_verifier: verifier,
      }),
    }),
    env
  )
  assert.equal(tokenRes.status, 200)
  const tokens = await tokenRes.json()
  assert.equal(tokens.scope, 'dock:public')
  const verified = await verifyBearerToken(new Request('https://dock.boomdee.dpdns.org/mcp', {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  }), env)
  assert.equal(verified.role, 'anonymous')
  assert.equal(verified.githubId, null)
})
