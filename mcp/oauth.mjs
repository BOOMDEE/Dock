import { DOCK_ICON_PNG_BASE64 } from './icon-data.mjs'

export const DOCK_ORIGIN = 'https://dock.boomdee.dpdns.org'
export const OAUTH_ISSUER = `${DOCK_ORIGIN}/mcp/oauth`
export const MCP_RESOURCE = `${DOCK_ORIGIN}/mcp`
export const DOCS_ORIGIN = 'https://docs.mcp.dock.boomdee.dpdns.org'
export const OWNER_SESSION_COOKIE_NAME = 'dock_owner_session'
const OAUTH_CSRF_COOKIE = 'dock_mcp_oauth_csrf'
const DEFAULT_OWNER_GITHUB_ID = '102970970'
const DEFAULT_OWNER_GITHUB_LOGIN = 'BOOMDEE'
const PENDING_TTL_MS = 10 * 60 * 1000
const CODE_TTL_MS = 5 * 60 * 1000
const ACCESS_TTL_OWNER_SEC = 3600
const ACCESS_TTL_PUBLIC_SEC = 86400
const REFRESH_TTL_SEC = 30 * 86400
const WEB_SESSION_TTL_SEC = 7 * 86400

const encoder = new TextEncoder()

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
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

function randomToken(bytesLength = 32) {
  const bytes = new Uint8Array(bytesLength)
  crypto.getRandomValues(bytes)
  return toBase64Url(bytes)
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(String(value)))
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

async function sha256Base64Url(value) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(String(value)))
  return toBase64Url(new Uint8Array(digest))
}

function timingSafeEqualString(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

function scopesMatch(requested, granted) {
  const parse = value => {
    if (typeof value !== 'string' || !value) return null
    const scopes = value.split(' ')
    if (scopes.some(scope => scope !== 'dock:public' && scope !== 'dock:owner') || new Set(scopes).size !== scopes.length) return null
    return scopes.sort().join(' ')
  }
  const requestedScopes = parse(requested)
  return requestedScopes !== null && requestedScopes === parse(granted)
}

function parseCookies(request) {
  const result = {}
  const header = request.headers.get('Cookie') || ''
  for (const part of header.split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    const name = part.slice(0, idx).trim()
    const raw = part.slice(idx + 1).trim()
    if (!name) continue
    try {
      result[name] = decodeURIComponent(raw)
    } catch {
      result[name] = raw
    }
  }
  return result
}

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      ...headers,
    },
  })
}

function htmlResponse(html, status = 200, headers = {}) {
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; form-action 'self' https: http: cue: claude: cursor: vscode: vscode-insiders:; frame-ancestors 'none'; base-uri 'none'",
      ...headers,
    },
  })
}

function isValidRedirectUri(uri) {
  if (typeof uri !== 'string' || uri.length < 4 || uri.length > 2048 || /[\u0000-\u001f\u007f]/.test(uri)) return false
  let parsed
  try {
    parsed = new URL(uri)
  } catch {
    return false
  }
  if (parsed.hash) return false
  if (parsed.protocol === 'https:') return true
  if (parsed.protocol === 'http:') {
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
    return host === 'localhost' || host === '127.0.0.1' || host === '::1'
  }
  const safeNativeSchemes = new Set([
    'cue:',
    'claude:',
    'cursor:',
    'vscode:',
    'vscode-insiders:',
    'windsurf:',
    'raycast:',
    'chatgpt:',
    'openai:',
  ])
  return safeNativeSchemes.has(parsed.protocol)
}

export function sanitizeReturnTo(value) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) {
    return '/'
  }
  if (/[\u0000-\u001f\u007f]/.test(value)) return '/'
  return value.length > 512 ? '/' : value
}

export function buildWwwAuthenticate(error) {
  const meta = `${DOCK_ORIGIN}/.well-known/oauth-protected-resource/mcp`
  if (error) {
    return `Bearer realm="Dock Files MCP", error="${error}", resource_metadata="${meta}"`
  }
  return `Bearer realm="Dock Files MCP", resource_metadata="${meta}"`
}

export function protectedResourceMetadataResponse() {
  return jsonResponse({
    resource: MCP_RESOURCE,
    authorization_servers: [OAUTH_ISSUER],
    scopes_supported: ['dock:public', 'dock:owner'],
    bearer_methods_supported: ['header'],
    resource_name: 'Dock Files MCP',
    resource_documentation: `${DOCS_ORIGIN}/`,
  })
}

export function authorizationServerMetadataResponse() {
  return jsonResponse({
    issuer: OAUTH_ISSUER,
    authorization_endpoint: `${OAUTH_ISSUER}/authorize`,
    token_endpoint: `${OAUTH_ISSUER}/token`,
    registration_endpoint: `${OAUTH_ISSUER}/register`,
    revocation_endpoint: `${OAUTH_ISSUER}/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
    scopes_supported: ['dock:public', 'dock:owner'],
    service_documentation: `${DOCS_ORIGIN}/`,
  })
}

export function serveIconResponse() {
  const binary = atob(DOCK_ICON_PNG_BASE64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': 'image/png',
      'Cache-Control': 'public, max-age=86400, immutable',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

export async function signOwnerSessionCookie(user, env) {
  const secret = env?.DOCK_SESSION_SECRET || ''
  if (!secret || secret.length < 16) return null
  const now = Math.floor(Date.now() / 1000)
  const payload = {
    sub: String(user.id),
    login: String(user.login),
    role: 'owner',
    iat: now,
    exp: now + WEB_SESSION_TTL_SEC,
  }
  const payloadB64 = toBase64Url(encoder.encode(JSON.stringify(payload)))
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sigB64 = toBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(payloadB64))))
  return `${OWNER_SESSION_COOKIE_NAME}=${payloadB64}.${sigB64}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${WEB_SESSION_TTL_SEC}`
}

function renderOAuthPage({ title, subtitle, clientName, redirectHost, notice, bodyHtml, footerNote }) {
  const iconDataUrl = `data:image/png;base64,${DOCK_ICON_PNG_BASE64}`
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)} · Dock Files</title>
  <link rel="icon" type="image/png" href="${iconDataUrl}" />
  <style>
    :root {
      --bg: #f7f7f8;
      --surface: #ffffff;
      --surface-subtle: #f4f4f6;
      --border: #e5e5e7;
      --text: #0d0d0f;
      --text-secondary: #5e6168;
      --text-muted: #8a8e96;
      --btn-primary-bg: #0d0d0f;
      --btn-primary-fg: #ffffff;
      --btn-primary-hover: #26262a;
      --btn-secondary-bg: #ffffff;
      --btn-secondary-fg: #0d0d0f;
      --btn-secondary-border: #d4d5da;
      --btn-secondary-hover: #f4f4f6;
      --danger-bg: #fef2f2;
      --danger-border: #fecaca;
      --danger-text: #991b1b;
      --shadow: 0 12px 36px rgba(13, 13, 15, 0.08), 0 1px 3px rgba(13, 13, 15, 0.05);
      --badge-bg: #eff6ff;
      --badge-text: #1d4ed8;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #0c0d10;
        --surface: #15171c;
        --surface-subtle: #1d2027;
        --border: #2a2e38;
        --text: #f3f4f6;
        --text-secondary: #a1a6b3;
        --text-muted: #707684;
        --btn-primary-bg: #f3f4f6;
        --btn-primary-fg: #0d0d0f;
        --btn-primary-hover: #ffffff;
        --btn-secondary-bg: transparent;
        --btn-secondary-fg: #e5e7eb;
        --btn-secondary-border: #363b47;
        --btn-secondary-hover: #1f232c;
        --danger-bg: rgba(153, 27, 27, 0.18);
        --danger-border: rgba(248, 113, 113, 0.35);
        --danger-text: #fca5a5;
        --shadow: 0 20px 50px rgba(0, 0, 0, 0.45);
        --badge-bg: rgba(59, 130, 246, 0.16);
        --badge-text: #93c5fd;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px 16px;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    .shell {
      width: 100%;
      max-width: 420px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 24px;
      padding: 32px 28px 26px;
      box-shadow: var(--shadow);
    }
    .brand {
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
    }
    .logo {
      width: 68px;
      height: 68px;
      border-radius: 18px;
      overflow: hidden;
      margin-bottom: 18px;
      box-shadow: 0 8px 22px rgba(11, 22, 44, 0.24);
    }
    .logo img { width: 100%; height: 100%; display: block; object-fit: cover; }
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      font-weight: 500;
      color: var(--badge-text);
      background: var(--badge-bg);
      padding: 4px 10px;
      border-radius: 999px;
      margin-bottom: 12px;
    }
    h1 {
      margin: 0;
      font-size: 22px;
      line-height: 1.3;
      font-weight: 600;
      letter-spacing: -0.02em;
    }
    .subtitle {
      margin: 8px 0 0;
      font-size: 14px;
      line-height: 1.55;
      color: var(--text-secondary);
    }
    .client-chip {
      margin-top: 18px;
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 12px 14px;
      border-radius: 14px;
      background: var(--surface-subtle);
      font-size: 13px;
    }
    .client-chip .label { color: var(--text-muted); flex-shrink: 0; }
    .client-chip .val {
      color: var(--text);
      font-weight: 500;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .notice {
      margin-top: 16px;
      padding: 12px 14px;
      border-radius: 14px;
      background: var(--danger-bg);
      border: 1px solid var(--danger-border);
      color: var(--danger-text);
      font-size: 13px;
      line-height: 1.5;
    }
    .perms {
      margin: 18px 0 22px;
      padding: 0;
      list-style: none;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .perms li {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      font-size: 13px;
      line-height: 1.5;
      color: var(--text-secondary);
    }
    .perms li svg {
      width: 16px;
      height: 16px;
      margin-top: 2px;
      flex-shrink: 0;
      color: var(--text);
    }
    .perms strong { color: var(--text); font-weight: 600; }
    .actions {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .btn {
      width: 100%;
      min-height: 46px;
      border-radius: 999px;
      padding: 12px 18px;
      font-size: 14px;
      font-weight: 500;
      font-family: inherit;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 9px;
      transition: background 0.15s ease, border-color 0.15s ease, transform 0.08s ease;
      text-decoration: none;
    }
    .btn:active { transform: scale(0.99); }
    .btn-primary {
      background: var(--btn-primary-bg);
      color: var(--btn-primary-fg);
      border: 1px solid transparent;
    }
    .btn-primary:hover { background: var(--btn-primary-hover); }
    .btn-secondary {
      background: var(--btn-secondary-bg);
      color: var(--btn-secondary-fg);
      border: 1px solid var(--btn-secondary-border);
    }
    .btn-secondary:hover { background: var(--btn-secondary-hover); }
    .btn svg { width: 17px; height: 17px; flex-shrink: 0; }
    .divider {
      display: flex;
      align-items: center;
      gap: 12px;
      font-size: 12px;
      color: var(--text-muted);
      margin: 2px 0;
    }
    .divider::before, .divider::after {
      content: "";
      flex: 1;
      height: 1px;
      background: var(--border);
    }
    .footer {
      margin-top: 20px;
      padding-top: 16px;
      border-top: 1px solid var(--border);
      text-align: center;
      font-size: 12px;
      line-height: 1.5;
      color: var(--text-muted);
    }
    .footer strong { color: var(--text-secondary); font-weight: 500; }
  </style>
</head>
<body>
  <main class="shell">
    <div class="brand">
      <div class="logo">
        <img src="${iconDataUrl}" alt="Dock Files" width="68" height="68" />
      </div>
      <div class="pill">只读 MCP 授权</div>
      <h1>${escapeHtml(title)}</h1>
      <p class="subtitle">${escapeHtml(subtitle)}</p>
    </div>
    ${
      clientName
        ? `<div class="client-chip">
      <span class="label">请求应用</span>
      <span class="val" title="${escapeHtml(redirectHost || '')}">${escapeHtml(clientName)}${redirectHost ? ` · ${escapeHtml(redirectHost)}` : ''}</span>
    </div>`
        : ''
    }
    ${notice ? `<div class="notice" role="alert">${escapeHtml(notice)}</div>` : ''}
    ${bodyHtml}
    <div class="footer">${footerNote}</div>
  </main>
</body>
</html>`
}

const GITHUB_SVG = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 .5C5.65.5.5 5.65.5 12a11.5 11.5 0 0 0 7.86 10.92c.58.1.79-.25.79-.56v-2c-3.2.7-3.87-1.36-3.87-1.36-.52-1.33-1.28-1.69-1.28-1.69-1.05-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.16 1.18a10.9 10.9 0 0 1 5.76 0c2.2-1.49 3.16-1.18 3.16-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.41-2.69 5.39-5.25 5.67.41.35.78 1.06.78 2.13v3.16c0 .31.21.67.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z"/></svg>`
const CHECK_SVG = `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16.25 5.5 8.2 13.75 3.75 9.3"/></svg>`
const LOCK_SVG = `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="9" width="12" height="8" rx="2"/><path d="M7 9V6.5a3 3 0 1 1 6 0V9"/></svg>`

export function renderConsentHtml({ requestId, csrfToken, clientName, redirectUri, notice, ownerLogin, scope }) {
  let redirectHost = ''
  try {
    const parsed = new URL(redirectUri)
    redirectHost = parsed.host || parsed.protocol.replace(/:$/, '')
  } catch {
    redirectHost = ''
  }

  const githubPermissionText = String(scope || 'dock:public dock:owner').split(' ').includes('dock:owner')
    ? `验证所有者 <strong>@${escapeHtml(ownerLogin)}</strong> 身份后，可读取公开文件及受 <code>folder.yaml</code> 保护的私有目录。`
    : `验证所有者 <strong>@${escapeHtml(ownerLogin)}</strong> 身份；本次仅请求公开文件访问权限，不会授予读取受保护目录的权限。`
  const bodyHtml = `
    <ul class="perms">
      <li>${GITHUB_SVG}<span><strong>使用GitHub继续：</strong>${githubPermissionText}</span></li>
      <li>${CHECK_SVG}<span><strong>在不使用OAuth的情况下继续：</strong>仅浏览与检索公开目录，受保护目录会自动隐藏。</span></li>
      <li>${LOCK_SVG}<span><strong>仅限只读：</strong>不授予写入、修改、删除权限，也不读取你的邮箱或仓库内容。</span></li>
    </ul>
    <form class="actions" method="POST" action="/mcp/oauth/choice">
      <input type="hidden" name="request_id" value="${escapeHtml(requestId)}" />
      <input type="hidden" name="csrf" value="${escapeHtml(csrfToken)}" />
      <button class="btn btn-primary" type="submit" name="action" value="github">
        ${GITHUB_SVG}
        <span>使用GitHub继续</span>
      </button>
      <div class="divider">或</div>
      <button class="btn btn-secondary" type="submit" name="action" value="anonymous">
        <span>在不使用OAuth的情况下继续</span>
      </button>
    </form>`

  return renderOAuthPage({
    title: '连接到 Dock Files MCP',
    subtitle: '选择访问方式以完成授权连接',
    clientName,
    redirectHost,
    notice,
    bodyHtml,
    footerNote: `连接后可随时撤销授权 · 受保护目录由 <strong>folder.yaml</strong> 控制`,
  })
}

function renderSimpleErrorHtml(title, message) {
  return renderOAuthPage({
    title,
    subtitle: message,
    bodyHtml: `<div class="actions"><a class="btn btn-secondary" href="${DOCK_ORIGIN}/">返回 Dock</a></div>`,
    footerNote: 'Dock Files MCP · OAuth 2.1',
  })
}

async function authDoFetch(env, path, body) {
  if (!env?.MCP_AUTH) throw new Error('auth-storage-unavailable')
  const id = env.MCP_AUTH.idFromName('dock-mcp-auth-v1')
  const stub = env.MCP_AUTH.get(id)
  const response = await stub.fetch(`https://auth.internal${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  })
  return response.json()
}

export async function verifyBearerToken(request, env) {
  const header = request.headers.get('Authorization') || ''
  const match = header.match(/^Bearer\s+(\S+)$/i)
  if (!match) return { present: false, valid: false }
  const token = match[1]
  if (token.length < 16 || token.length > 512) return { present: true, valid: false }
  const tokenHash = await sha256Hex(token)
  const record = await authDoFetch(env, '/token/verify', { tokenHash, now: Date.now() })
  if (!record || !record.valid) return { present: true, valid: false }
  if (record.resource && record.resource !== MCP_RESOURCE) return { present: true, valid: false }
  const scopes = String(record.scope || '').split(' ')
  if (!scopes.includes('dock:public') || scopes.some(scope => scope !== 'dock:public' && scope !== 'dock:owner')) {
    return { present: true, valid: false }
  }
  const role = record.role === 'owner' && scopes.includes('dock:owner') ? 'owner' : 'anonymous'
  return {
    present: true,
    valid: true,
    role,
    scope: record.scope || 'dock:public',
    githubId: record.githubId || null,
    githubLogin: record.githubLogin || null,
    clientId: record.clientId || null,
  }
}

export async function verifyOwnerSessionCookie(request, env) {
  const token = parseCookies(request)[OWNER_SESSION_COOKIE_NAME]
  const secret = env?.DOCK_SESSION_SECRET || ''
  if (typeof token !== 'string' || !token || token.length > 2048 || !secret || secret.length < 16) return null
  const parts = token.split('.')
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null
  const actualSig = fromBase64Url(parts[1])
  if (!actualSig) return null
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const expectedSig = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(parts[0])))
  if (!timingSafeEqualString(toBase64Url(actualSig), toBase64Url(expectedSig))) return null
  const payloadBytes = fromBase64Url(parts[0])
  if (!payloadBytes) return null
  let record
  try {
    record = JSON.parse(new TextDecoder().decode(payloadBytes))
  } catch {
    return null
  }
  if (!record || typeof record !== 'object' || Array.isArray(record)) return null
  const now = Math.floor(Date.now() / 1000)
  const expectedId = String(env?.OWNER_GITHUB_ID ?? DEFAULT_OWNER_GITHUB_ID)
  const expectedLogin = String(env?.OWNER_GITHUB_LOGIN ?? DEFAULT_OWNER_GITHUB_LOGIN).toLowerCase()
  if (record.role !== 'owner') return null
  if (typeof record.sub !== 'string' || record.sub !== expectedId) return null
  if (typeof record.login !== 'string' || record.login.toLowerCase() !== expectedLogin) return null
  if (typeof record.exp !== 'number' || !Number.isFinite(record.exp) || record.exp <= now) return null
  if (typeof record.iat !== 'number' || !Number.isFinite(record.iat) || record.iat > now + 60) return null
  return { sub: record.sub, login: record.login, role: 'owner', exp: record.exp, iat: record.iat }
}
async function parseBodyParams(request) {
  const contentType = (request.headers.get('Content-Type') || '').toLowerCase()
  const raw = await request.text()
  if (raw.length > 16 * 1024) throw new Error('body-too-large')
  if (contentType.includes('application/x-www-form-urlencoded')) {
    const result = {}
    for (const [key, value] of new URLSearchParams(raw).entries()) {
      if (Object.hasOwn(result, key)) throw new Error('duplicate-parameter')
      result[key] = value
    }
    return result
  }
  if (contentType.includes('application/json')) {
    const parsed = JSON.parse(raw || '{}')
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  }
  return Object.fromEntries(new URLSearchParams(raw).entries())
}

function redirectWithParams(redirectUri, params) {
  const url = new URL(redirectUri)
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }
  return new Response(null, {
    status: 302,
    headers: { Location: url.toString(), 'Cache-Control': 'no-store' },
  })
}

export async function handleOAuthRequest(request, env) {
  const url = new URL(request.url)
  const pathname = url.pathname
  const ownerId = String(env?.OWNER_GITHUB_ID || DEFAULT_OWNER_GITHUB_ID)
  const ownerLogin = String(env?.OWNER_GITHUB_LOGIN || DEFAULT_OWNER_GITHUB_LOGIN)

  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Max-Age': '600',
      },
    })
  }

  // RFC 7591 Dynamic Client Registration
  if (pathname === '/mcp/oauth/register' && request.method === 'POST') {
    let payload
    try {
      payload = await parseBodyParams(request)
    } catch {
      return jsonResponse({ error: 'invalid_client_metadata', error_description: 'Invalid JSON body.' }, 400)
    }
    const redirectUris = Array.isArray(payload.redirect_uris) ? payload.redirect_uris : []
    if (redirectUris.length === 0 || redirectUris.length > 10 || !redirectUris.every(isValidRedirectUri)) {
      return jsonResponse({ error: 'invalid_redirect_uri', error_description: 'One or more redirect_uris are invalid.' }, 400)
    }
    const clientName =
      typeof payload.client_name === 'string' && payload.client_name.trim()
        ? payload.client_name.trim().slice(0, 80)
        : 'MCP Client'
    const authMethod = payload.token_endpoint_auth_method === 'client_secret_post' ? 'client_secret_post' : 'none'
    const clientId = `dock_${randomToken(18)}`
    const clientSecret = authMethod === 'client_secret_post' ? randomToken(32) : null
    const clientSecretHash = clientSecret ? await sha256Hex(clientSecret) : null

    await authDoFetch(env, '/client/create', {
      clientId,
      clientSecretHash,
      clientName,
      redirectUris,
      authMethod,
      createdAt: Date.now(),
    })

    return jsonResponse(
      {
        client_id: clientId,
        ...(clientSecret ? { client_secret: clientSecret } : {}),
        client_id_issued_at: Math.floor(Date.now() / 1000),
        client_name: clientName,
        redirect_uris: redirectUris,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: authMethod,
        scope: 'dock:public dock:owner',
      },
      201
    )
  }

  // OAuth 2.1 Authorization Endpoint (Consent Page)
  if (pathname === '/mcp/oauth/authorize' && request.method === 'GET') {
    const clientId = url.searchParams.get('client_id') || ''
    const redirectUri = url.searchParams.get('redirect_uri') || ''
    const responseType = url.searchParams.get('response_type') || ''
    const state = url.searchParams.get('state') || ''
    const codeChallenge = url.searchParams.get('code_challenge') || ''
    const codeChallengeMethod = url.searchParams.get('code_challenge_method') || ''
    const scope = url.searchParams.get('scope') || 'dock:public dock:owner'
    const scopeValues = scope.split(' ')
    const resourceValues = url.searchParams.getAll('resource')
    const resource = resourceValues.length ? resourceValues[0] : MCP_RESOURCE

    if (responseType !== 'code') {
      return htmlResponse(renderSimpleErrorHtml('无效的授权请求', '仅支持 response_type=code。'), 400)
    }
    if (!clientId || !redirectUri || !isValidRedirectUri(redirectUri)) {
      return htmlResponse(renderSimpleErrorHtml('无效的授权请求', '必须提供有效的 client_id 和 redirect_uri。'), 400)
    }
    if (resourceValues.length > 1 || resource !== MCP_RESOURCE) {
      return htmlResponse(renderSimpleErrorHtml('资源不匹配', '此授权服务器仅为 Dock MCP 资源签发令牌。'), 400)
    }
    if (!codeChallenge || !/^[A-Za-z0-9_-]{43}$/.test(codeChallenge) || codeChallengeMethod !== 'S256') {
      return htmlResponse(renderSimpleErrorHtml('缺少 PKCE 参数', '为保障安全，必须提供 S256 方式的 code_challenge。'), 400)
    }
    if (!scopeValues.every(value => value === 'dock:public' || value === 'dock:owner') ||
        new Set(scopeValues).size !== scopeValues.length || !scopeValues.includes('dock:public')) {
      return htmlResponse(renderSimpleErrorHtml('无效的授权范围', 'scope 仅支持 dock:public，可选 dock:owner。'), 400)
    }
    const client = await authDoFetch(env, '/client/get', { clientId })
    if (!client || !client.found || !Array.isArray(client.redirectUris) || !client.redirectUris.includes(redirectUri)) {
      return htmlResponse(renderSimpleErrorHtml('客户端未注册', 'client_id 或 redirect_uri 无效，请重新连接。'), 400)
    }

    const requestId = randomToken(24)
    const csrfToken = randomToken(24)
    await authDoFetch(env, '/pending/create', {
      requestId,
      csrfHash: await sha256Hex(csrfToken),
      mode: 'mcp',
      clientId,
      clientName: client.clientName,
      redirectUri,
      state,
      codeChallenge,
      codeChallengeMethod: 'S256',
      scope,
      resource,
      expiresAt: Date.now() + PENDING_TTL_MS,
    })

    const html = renderConsentHtml({
      requestId,
      csrfToken,
      clientName: client.clientName,
      redirectUri,
      ownerLogin,
      scope,
    })
    return htmlResponse(html, 200, {
      'Set-Cookie': `${OAUTH_CSRF_COOKIE}=${csrfToken}; Path=/mcp/oauth; HttpOnly; Secure; SameSite=Lax; Max-Age=600`,
    })
  }

  // Handle consent choice: "在不使用OAuth的情况下继续" or "使用GitHub继续"
  if (pathname === '/mcp/oauth/choice' && request.method === 'POST') {
    let body
    try {
      body = await parseBodyParams(request)
    } catch {
      return htmlResponse(renderSimpleErrorHtml('请求无效', '无法解析表单数据。'), 400)
    }
    const requestId = String(body.request_id || '')
    const csrfForm = String(body.csrf || '')
    const action = String(body.action || '')
    const cookies = parseCookies(request)
    const csrfCookie = cookies[OAUTH_CSRF_COOKIE] || ''

    if (!requestId || !csrfForm || !csrfCookie || !timingSafeEqualString(csrfForm, csrfCookie)) {
      return htmlResponse(renderSimpleErrorHtml('会话校验失败', '请返回客户端重新发起授权连接。'), 403)
    }
    const csrfHash = await sha256Hex(csrfForm)
    const pending = await authDoFetch(env, '/pending/get', { requestId, now: Date.now() })
    if (!pending || !pending.found || !timingSafeEqualString(pending.csrfHash, csrfHash)) {
      return htmlResponse(renderSimpleErrorHtml('授权请求已过期', '请返回客户端重新发起连接。'), 400)
    }

    if (action === 'anonymous') {
      await authDoFetch(env, '/pending/delete', { requestId })
      const code = randomToken(32)
      await authDoFetch(env, '/code/create', {
        codeHash: await sha256Hex(code),
        clientId: pending.clientId,
        redirectUri: pending.redirectUri,
        codeChallenge: pending.codeChallenge,
        role: 'anonymous',
        scope: 'dock:public',
        githubId: null,
        githubLogin: null,
        resource: pending.resource,
        expiresAt: Date.now() + CODE_TTL_MS,
      })
      return redirectWithParams(pending.redirectUri, {
        code,
        ...(pending.state ? { state: pending.state } : {}),
      })
    }

    if (action === 'github') {
      const ghClientId = env?.GITHUB_OAUTH_CLIENT_ID
      const ghClientSecret = env?.GITHUB_OAUTH_CLIENT_SECRET
      if (!ghClientId || !ghClientSecret) {
        return htmlResponse(
          renderConsentHtml({
            requestId,
            csrfToken: csrfForm,
            clientName: pending.clientName,
            redirectUri: pending.redirectUri,
            ownerLogin,
            scope: pending.scope,
            notice: '服务端尚未配置 GitHub OAuth 应用密钥，目前可先选择“在不使用OAuth的情况下继续”。',
          }),
          503
        )
      }
      const ghState = randomToken(24)
      await authDoFetch(env, '/pending/set-github-state', {
        requestId,
        ghStateHash: await sha256Hex(ghState),
        expiresAt: Date.now() + PENDING_TTL_MS,
      })
      const authorizeUrl = new URL('https://github.com/login/oauth/authorize')
      authorizeUrl.searchParams.set('client_id', ghClientId)
      authorizeUrl.searchParams.set('redirect_uri', `${OAUTH_ISSUER}/github/callback`)
      authorizeUrl.searchParams.set('scope', 'read:user')
      authorizeUrl.searchParams.set('state', ghState)
      return new Response(null, {
        status: 302,
        headers: { Location: authorizeUrl.toString(), 'Cache-Control': 'no-store' },
      })
    }

    return htmlResponse(renderSimpleErrorHtml('无效操作', '请选择页面提供的授权选项。'), 400)
  }

  // Dock Web UI owner GitHub login entry point (same origin `dock.boomdee.dpdns.org`)
  if (pathname === '/mcp/oauth/web/login' && request.method === 'GET') {
    const ghClientId = env?.GITHUB_OAUTH_CLIENT_ID
    const ghClientSecret = env?.GITHUB_OAUTH_CLIENT_SECRET
    if (!ghClientId || !ghClientSecret || !env?.DOCK_SESSION_SECRET) {
      return htmlResponse(renderSimpleErrorHtml('尚未配置 GitHub 登录', '服务端还未配置 GitHub OAuth 或会话密钥。'), 503)
    }
    const returnTo = sanitizeReturnTo(url.searchParams.get('returnTo') || '/')
    const requestId = randomToken(24)
    const csrfToken = randomToken(24)
    const ghState = randomToken(24)
    await authDoFetch(env, '/pending/create', {
      requestId,
      csrfHash: await sha256Hex(csrfToken),
      ghStateHash: await sha256Hex(ghState),
      mode: 'web',
      returnTo,
      expiresAt: Date.now() + PENDING_TTL_MS,
    })
    const authorizeUrl = new URL('https://github.com/login/oauth/authorize')
    authorizeUrl.searchParams.set('client_id', ghClientId)
    authorizeUrl.searchParams.set('redirect_uri', `${OAUTH_ISSUER}/github/callback`)
    authorizeUrl.searchParams.set('scope', 'read:user')
    authorizeUrl.searchParams.set('state', ghState)
    return new Response(null, {
      status: 302,
      headers: {
        Location: authorizeUrl.toString(),
        'Cache-Control': 'no-store',
        'Set-Cookie': `${OAUTH_CSRF_COOKIE}=${csrfToken}; Path=/mcp/oauth; HttpOnly; Secure; SameSite=Lax; Max-Age=600`,
      },
    })
  }

  if (pathname === '/mcp/oauth/web/logout' && (request.method === 'POST' || request.method === 'GET')) {
    const returnTo = sanitizeReturnTo(url.searchParams.get('returnTo') || '/')
    return new Response(null, {
      status: 302,
      headers: {
        Location: `${DOCK_ORIGIN}${returnTo}`,
        'Cache-Control': 'no-store',
        'Set-Cookie': `${OWNER_SESSION_COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
      },
    })
  }

  // GitHub OAuth Callback (handles both MCP and Dock Web owner sign-in)
  if (pathname === '/mcp/oauth/github/callback' && request.method === 'GET') {
    const ghCode = url.searchParams.get('code') || ''
    const ghState = url.searchParams.get('state') || ''
    const ghError = url.searchParams.get('error') || ''
    const cookies = parseCookies(request)
    const csrfCookie = cookies[OAUTH_CSRF_COOKIE] || ''

    if (!ghState || !csrfCookie) {
      return htmlResponse(renderSimpleErrorHtml('登录状态无效', '未找到有效的 OAuth 会话 Cookie，请重试。'), 400)
    }

    const pending = await authDoFetch(env, '/pending/consume-by-gh-state', {
      ghStateHash: await sha256Hex(ghState),
      now: Date.now(),
    })
    if (!pending || !pending.found) {
      return htmlResponse(renderSimpleErrorHtml('授权已过期', '请重新发起 GitHub 登录。'), 400)
    }
    const csrfHash = await sha256Hex(csrfCookie)
    if (!timingSafeEqualString(pending.csrfHash, csrfHash)) {
      return htmlResponse(renderSimpleErrorHtml('会话校验失败', '请重新发起 GitHub 登录。'), 403)
    }

    if (ghError || !ghCode) {
      if (pending.mode === 'web') {
        return htmlResponse(renderSimpleErrorHtml('已取消登录', '你已取消 GitHub 登录。'), 400)
      }
      const newReqId = randomToken(24)
      await authDoFetch(env, '/pending/create', {
        ...pending,
        requestId: newReqId,
        ghStateHash: null,
        expiresAt: Date.now() + PENDING_TTL_MS,
      })
      return htmlResponse(
        renderConsentHtml({
          requestId: newReqId,
          csrfToken: csrfCookie,
          clientName: pending.clientName,
          redirectUri: pending.redirectUri,
          ownerLogin,
          scope: pending.scope,
          notice: '已取消 GitHub 授权。你可以重试，或选择“在不使用OAuth的情况下继续”。',
        }),
        200
      )
    }

    const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'User-Agent': 'Dock-Files-MCP-OAuth',
      },
      body: JSON.stringify({
        client_id: env.GITHUB_OAUTH_CLIENT_ID,
        client_secret: env.GITHUB_OAUTH_CLIENT_SECRET,
        code: ghCode,
        redirect_uri: `${OAUTH_ISSUER}/github/callback`,
      }),
    })
    if (!tokenRes.ok) {
      return htmlResponse(renderSimpleErrorHtml('GitHub 验证失败', '无法交换 GitHub 授权码，请稍后重试。'), 502)
    }
    const tokenJson = await tokenRes.json()
    if (!tokenJson?.access_token) {
      return htmlResponse(renderSimpleErrorHtml('GitHub 验证失败', 'GitHub 未返回有效的访问令牌。'), 502)
    }

    const userRes = await fetch('https://api.github.com/user', {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${tokenJson.access_token}`,
        'User-Agent': 'Dock-Files-MCP-OAuth',
      },
    })
    if (!userRes.ok) {
      return htmlResponse(renderSimpleErrorHtml('GitHub 用户信息获取失败', '请稍后重试。'), 502)
    }
    const ghUser = await userRes.json()
    const isOwner =
      ghUser &&
      String(ghUser.id) === ownerId &&
      typeof ghUser.login === 'string' &&
      ghUser.login.toLowerCase() === ownerLogin.toLowerCase()

    if (!isOwner) {
      if (pending.mode === 'web') {
        return htmlResponse(
          renderSimpleErrorHtml(
            '无权访问私有目录',
            `当前登录的 GitHub 账号 @${ghUser?.login || 'unknown'} 不是此 Dock 的所有者。`
          ),
          403
        )
      }
      const newReqId = randomToken(24)
      await authDoFetch(env, '/pending/create', {
        ...pending,
        requestId: newReqId,
        ghStateHash: null,
        expiresAt: Date.now() + PENDING_TTL_MS,
      })
      return htmlResponse(
        renderConsentHtml({
          requestId: newReqId,
          csrfToken: csrfCookie,
          clientName: pending.clientName,
          redirectUri: pending.redirectUri,
          ownerLogin,
          scope: pending.scope,
          notice: `当前登录的 GitHub 账号 @${ghUser?.login || 'unknown'} 无权访问私有目录。仅 @${ownerLogin} 可使用所有者权限；你也可以选择“在不使用OAuth的情况下继续”。`,
        }),
        403
      )
    }

    if (pending.mode === 'web') {
      const cookie = await signOwnerSessionCookie(ghUser, env)
      if (!cookie) {
        return htmlResponse(renderSimpleErrorHtml('会话配置错误', '服务端缺少会话密钥。'), 503)
      }
      const headers = new Headers({
        Location: `${DOCK_ORIGIN}${sanitizeReturnTo(pending.returnTo)}`,
        'Cache-Control': 'no-store',
      })
      headers.append('Set-Cookie', cookie)
      headers.append('Set-Cookie', `${OAUTH_CSRF_COOKIE}=; Path=/mcp/oauth; HttpOnly; Secure; SameSite=Lax; Max-Age=0`)
      return new Response(null, { status: 302, headers })
    }

    const code = randomToken(32)
    const ownerScopeGranted = String(pending.scope || '').split(' ').includes('dock:owner')
    await authDoFetch(env, '/code/create', {
      codeHash: await sha256Hex(code),
      clientId: pending.clientId,
      redirectUri: pending.redirectUri,
      codeChallenge: pending.codeChallenge,
      role: ownerScopeGranted ? 'owner' : 'anonymous',
      scope: ownerScopeGranted ? 'dock:owner dock:public' : 'dock:public',
      githubId: ownerScopeGranted ? String(ghUser.id) : null,
      githubLogin: ownerScopeGranted ? ghUser.login : null,
      resource: pending.resource,
      expiresAt: Date.now() + CODE_TTL_MS,
    })

    const redirectResponse = redirectWithParams(pending.redirectUri, {
      code,
      ...(pending.state ? { state: pending.state } : {}),
    })
    redirectResponse.headers.append(
      'Set-Cookie',
      `${OAUTH_CSRF_COOKIE}=; Path=/mcp/oauth; HttpOnly; Secure; SameSite=Lax; Max-Age=0`
    )
    return redirectResponse
  }

  // OAuth 2.1 Token Endpoint
  if (pathname === '/mcp/oauth/token' && request.method === 'POST') {
    let params
    try {
      params = await parseBodyParams(request)
    } catch {
      return jsonResponse({ error: 'invalid_request', error_description: 'Invalid request body.' }, 400)
    }
    const grantType = params.grant_type || ''
    const clientId = String(params.client_id || '')
    const clientSecret = typeof params.client_secret === 'string' ? params.client_secret : ''
    if (Object.hasOwn(params, 'resource') && params.resource !== MCP_RESOURCE) {
      return jsonResponse({ error: 'invalid_target', error_description: 'The requested resource is not supported.' }, 400)
    }

    if (grantType === 'authorization_code') {
      const code = String(params.code || '')
      const redirectUri = String(params.redirect_uri || '')
      const codeVerifier = String(params.code_verifier || '')
      if (!code || !clientId || !redirectUri || !codeVerifier) {
        return jsonResponse({ error: 'invalid_request', error_description: 'code, client_id, redirect_uri, and code_verifier are required.' }, 400)
      }
      if (!/^[A-Za-z0-9._~-]{43,128}$/.test(codeVerifier)) {
        return jsonResponse({ error: 'invalid_grant', error_description: 'PKCE verification failed.' }, 400)
      }
      const codeHash = await sha256Hex(code)
      const codeRecord = await authDoFetch(env, '/code/get', { codeHash, now: Date.now() })
      if (!codeRecord || !codeRecord.found) {
        return jsonResponse({ error: 'invalid_grant', error_description: 'Authorization code is invalid or expired.' }, 400)
      }
      if (codeRecord.clientId !== clientId) {
        return jsonResponse({ error: 'invalid_grant', error_description: 'client_id mismatch.' }, 400)
      }
      if (codeRecord.redirectUri !== redirectUri || (codeRecord.resource && codeRecord.resource !== MCP_RESOURCE)) {
        return jsonResponse({ error: 'invalid_grant', error_description: 'redirect_uri mismatch.' }, 400)
      }
      if (Object.hasOwn(params, 'scope') && !scopesMatch(params.scope, codeRecord.scope)) {
        return jsonResponse({ error: 'invalid_scope', error_description: 'The requested scope differs from the authorization grant.' }, 400)
      }
      const client = await authDoFetch(env, '/client/get', { clientId })
      if (!client?.found || !Array.isArray(client.redirectUris) || !client.redirectUris.includes(redirectUri)) {
        return jsonResponse({ error: 'invalid_grant', error_description: 'client_id or redirect_uri mismatch.' }, 400)
      }
      if (client.authMethod === 'client_secret_post') {
        if (!clientSecret || !timingSafeEqualString(await sha256Hex(clientSecret), client.clientSecretHash)) {
          return jsonResponse({ error: 'invalid_client', error_description: 'Invalid client credentials.' }, 401)
        }
      }
      const computedChallenge = await sha256Base64Url(codeVerifier)
      if (!timingSafeEqualString(computedChallenge, codeRecord.codeChallenge)) {
        return jsonResponse({ error: 'invalid_grant', error_description: 'PKCE verification failed.' }, 400)
      }
      const consumedCode = await authDoFetch(env, '/code/consume', {
        codeHash,
        clientId,
        redirectUri,
        resource: codeRecord.resource || MCP_RESOURCE,
        codeChallenge: codeRecord.codeChallenge,
        now: Date.now(),
      })
      if (!consumedCode || !consumedCode.found) {
        return jsonResponse({ error: 'invalid_grant', error_description: 'Authorization code is invalid, expired, or already used.' }, 400)
      }

      const accessToken = `dka_${randomToken(32)}`
      const refreshToken = `dkr_${randomToken(32)}`
      const ttlSec = codeRecord.role === 'owner' ? ACCESS_TTL_OWNER_SEC : ACCESS_TTL_PUBLIC_SEC
      const now = Date.now()
      await authDoFetch(env, '/token/issue', {
        accessHash: await sha256Hex(accessToken),
        refreshHash: await sha256Hex(refreshToken),
        clientId: codeRecord.clientId,
        role: codeRecord.role,
        scope: codeRecord.scope,
        githubId: codeRecord.githubId,
        githubLogin: codeRecord.githubLogin,
        resource: MCP_RESOURCE,
        accessExpiresAt: now + ttlSec * 1000,
        refreshExpiresAt: now + REFRESH_TTL_SEC * 1000,
        createdAt: now,
      })

      return jsonResponse({
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: ttlSec,
        refresh_token: refreshToken,
        scope: codeRecord.scope,
      })
    }

    if (grantType === 'refresh_token') {
      const refreshToken = String(params.refresh_token || '')
      if (!refreshToken || !clientId) {
        return jsonResponse({ error: 'invalid_request', error_description: 'refresh_token and client_id are required.' }, 400)
      }
      const refreshHash = await sha256Hex(refreshToken)
      const oldRecord = await authDoFetch(env, '/token/get-refresh', {
        refreshHash,
        now: Date.now(),
      })
      if (!oldRecord || !oldRecord.found) {
        return jsonResponse({ error: 'invalid_grant', error_description: 'Refresh token is invalid or expired.' }, 400)
      }
      if (oldRecord.clientId !== clientId || (oldRecord.resource && oldRecord.resource !== MCP_RESOURCE)) {
        return jsonResponse({ error: 'invalid_grant', error_description: 'client_id mismatch.' }, 400)
      }
      if (Object.hasOwn(params, 'scope') && !scopesMatch(params.scope, oldRecord.scope)) {
        return jsonResponse({ error: 'invalid_scope', error_description: 'The requested scope differs from the refresh grant.' }, 400)
      }
      const client = await authDoFetch(env, '/client/get', { clientId })
      if (!client?.found) {
        return jsonResponse({ error: 'invalid_grant', error_description: 'client_id mismatch.' }, 400)
      }
      if (client.authMethod === 'client_secret_post') {
        if (!clientSecret || !timingSafeEqualString(await sha256Hex(clientSecret), client.clientSecretHash)) {
          return jsonResponse({ error: 'invalid_client', error_description: 'Invalid client credentials.' }, 401)
        }
      }
      const consumedRefresh = await authDoFetch(env, '/token/consume-refresh', {
        refreshHash,
        clientId,
        resource: oldRecord.resource || MCP_RESOURCE,
        now: Date.now(),
      })
      if (!consumedRefresh || !consumedRefresh.found) {
        return jsonResponse({ error: 'invalid_grant', error_description: 'Refresh token is invalid, expired, or already used.' }, 400)
      }

      const newAccess = `dka_${randomToken(32)}`
      const newRefresh = `dkr_${randomToken(32)}`
      const ttlSec = oldRecord.role === 'owner' ? ACCESS_TTL_OWNER_SEC : ACCESS_TTL_PUBLIC_SEC
      const now = Date.now()
      await authDoFetch(env, '/token/issue', {
        accessHash: await sha256Hex(newAccess),
        refreshHash: await sha256Hex(newRefresh),
        clientId: oldRecord.clientId,
        role: oldRecord.role,
        scope: oldRecord.scope,
        githubId: oldRecord.githubId,
        githubLogin: oldRecord.githubLogin,
        resource: MCP_RESOURCE,
        accessExpiresAt: now + ttlSec * 1000,
        refreshExpiresAt: now + REFRESH_TTL_SEC * 1000,
        createdAt: now,
      })

      return jsonResponse({
        access_token: newAccess,
        token_type: 'Bearer',
        expires_in: ttlSec,
        refresh_token: newRefresh,
        scope: oldRecord.scope,
      })
    }

    return jsonResponse({ error: 'unsupported_grant_type' }, 400)
  }

  // OAuth 2.1 Revocation Endpoint
  if (pathname === '/mcp/oauth/revoke' && request.method === 'POST') {
    let params
    try {
      params = await parseBodyParams(request)
    } catch {
      return jsonResponse({ error: 'invalid_request' }, 400)
    }
    const token = String(params.token || '')
    if (token) {
      await authDoFetch(env, '/token/revoke', { tokenHash: await sha256Hex(token) })
    }
    return jsonResponse({ revoked: true }, 200)
  }

  return new Response('Not found.', { status: 404 })
}

export class DockMcpAuthDurableObject {
  constructor(state) {
    this.state = state
    this.sql = state.storage.sql
    this.sql.exec(`CREATE TABLE IF NOT EXISTS oauth_clients (
      client_id TEXT PRIMARY KEY,
      client_secret_hash TEXT,
      client_name TEXT NOT NULL,
      redirect_uris_json TEXT NOT NULL,
      auth_method TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )`)
    this.sql.exec(`CREATE TABLE IF NOT EXISTS oauth_pending (
      request_id TEXT PRIMARY KEY,
      csrf_hash TEXT NOT NULL,
      gh_state_hash TEXT,
      mode TEXT NOT NULL,
      client_id TEXT,
      client_name TEXT,
      redirect_uri TEXT,
      state TEXT,
      return_to TEXT,
      code_challenge TEXT,
      scope TEXT,
      resource TEXT,
      expires_at INTEGER NOT NULL
    )`)
    this.sql.exec(`CREATE TABLE IF NOT EXISTS oauth_codes (
      code_hash TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      redirect_uri TEXT NOT NULL,
      code_challenge TEXT NOT NULL,
      role TEXT NOT NULL,
      scope TEXT NOT NULL,
      github_id TEXT,
      github_login TEXT,
      resource TEXT,
      expires_at INTEGER NOT NULL
    )`)
    this.sql.exec(`CREATE TABLE IF NOT EXISTS oauth_tokens (
      access_hash TEXT PRIMARY KEY,
      refresh_hash TEXT UNIQUE NOT NULL,
      client_id TEXT NOT NULL,
      role TEXT NOT NULL,
      scope TEXT NOT NULL,
      github_id TEXT,
      github_login TEXT,
      resource TEXT,
      access_expires_at INTEGER NOT NULL,
      refresh_expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    )`)
    try {
      this.sql.exec('ALTER TABLE oauth_tokens ADD COLUMN resource TEXT')
    } catch (error) {
      if (!/duplicate column name/i.test(String(error?.message || error))) throw error
    }
  }

  cleanup(now) {
    this.sql.exec('DELETE FROM oauth_pending WHERE expires_at <= ?', now)
    this.sql.exec('DELETE FROM oauth_codes WHERE expires_at <= ?', now)
    this.sql.exec('DELETE FROM oauth_tokens WHERE refresh_expires_at <= ?', now)
  }

  async fetch(request) {
    const url = new URL(request.url)
    const body = await request.json().catch(() => ({}))
    const now = Number(body.now) || Date.now()
    this.cleanup(now)

    if (url.pathname === '/client/create') {
      this.sql.exec(
        'INSERT OR REPLACE INTO oauth_clients (client_id, client_secret_hash, client_name, redirect_uris_json, auth_method, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        body.clientId,
        body.clientSecretHash || null,
        body.clientName,
        JSON.stringify(body.redirectUris || []),
        body.authMethod || 'none',
        now
      )
      return new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json' } })
    }

    if (url.pathname === '/client/get') {
      const rows = this.sql.exec('SELECT * FROM oauth_clients WHERE client_id = ?', body.clientId).toArray()
      if (!rows.length) return new Response(JSON.stringify({ found: false }), { headers: { 'Content-Type': 'application/json' } })
      const row = rows[0]
      return new Response(
        JSON.stringify({
          found: true,
          clientId: row.client_id,
          clientSecretHash: row.client_secret_hash,
          clientName: row.client_name,
          redirectUris: JSON.parse(row.redirect_uris_json),
          authMethod: row.auth_method,
        }),
        { headers: { 'Content-Type': 'application/json' } }
      )
    }

    if (url.pathname === '/pending/create') {
      this.sql.exec(
        `INSERT OR REPLACE INTO oauth_pending (
          request_id, csrf_hash, gh_state_hash, mode, client_id, client_name, redirect_uri, state, return_to, code_challenge, scope, resource, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        body.requestId,
        body.csrfHash,
        body.ghStateHash || null,
        body.mode || 'mcp',
        body.clientId || null,
        body.clientName || null,
        body.redirectUri || null,
        body.state || null,
        body.returnTo || null,
        body.codeChallenge || null,
        body.scope || null,
        body.resource || null,
        body.expiresAt
      )
      return new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json' } })
    }

    if (url.pathname === '/pending/get') {
      const rows = this.sql.exec('SELECT * FROM oauth_pending WHERE request_id = ? AND expires_at > ?', body.requestId, now).toArray()
      if (!rows.length) return new Response(JSON.stringify({ found: false }), { headers: { 'Content-Type': 'application/json' } })
      const r = rows[0]
      return new Response(
        JSON.stringify({
          found: true,
          requestId: r.request_id,
          csrfHash: r.csrf_hash,
          mode: r.mode,
          clientId: r.client_id,
          clientName: r.client_name,
          redirectUri: r.redirect_uri,
          state: r.state,
          returnTo: r.return_to,
          codeChallenge: r.code_challenge,
          scope: r.scope,
          resource: r.resource,
        }),
        { headers: { 'Content-Type': 'application/json' } }
      )
    }

    if (url.pathname === '/pending/set-github-state') {
      this.sql.exec(
        'UPDATE oauth_pending SET gh_state_hash = ?, expires_at = ? WHERE request_id = ?',
        body.ghStateHash,
        body.expiresAt,
        body.requestId
      )
      return new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json' } })
    }

    if (url.pathname === '/pending/delete') {
      this.sql.exec('DELETE FROM oauth_pending WHERE request_id = ?', body.requestId)
      return new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json' } })
    }

    if (url.pathname === '/pending/consume-by-gh-state') {
      const rows = this.sql
        .exec('SELECT * FROM oauth_pending WHERE gh_state_hash = ? AND expires_at > ?', body.ghStateHash, now)
        .toArray()
      if (!rows.length) return new Response(JSON.stringify({ found: false }), { headers: { 'Content-Type': 'application/json' } })
      const r = rows[0]
      this.sql.exec('DELETE FROM oauth_pending WHERE request_id = ?', r.request_id)
      return new Response(
        JSON.stringify({
          found: true,
          requestId: r.request_id,
          csrfHash: r.csrf_hash,
          mode: r.mode,
          clientId: r.client_id,
          clientName: r.client_name,
          redirectUri: r.redirect_uri,
          state: r.state,
          returnTo: r.return_to,
          codeChallenge: r.code_challenge,
          scope: r.scope,
          resource: r.resource,
        }),
        { headers: { 'Content-Type': 'application/json' } }
      )
    }

    if (url.pathname === '/code/create') {
      this.sql.exec(
        `INSERT INTO oauth_codes (
          code_hash, client_id, redirect_uri, code_challenge, role, scope, github_id, github_login, resource, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        body.codeHash,
        body.clientId,
        body.redirectUri,
        body.codeChallenge,
        body.role,
        body.scope,
        body.githubId || null,
        body.githubLogin || null,
        body.resource || null,
        body.expiresAt
      )
      return new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json' } })
    }

    if (url.pathname === '/code/get') {
      const rows = this.sql.exec('SELECT * FROM oauth_codes WHERE code_hash = ? AND expires_at > ?', body.codeHash, now).toArray()
      if (!rows.length) return new Response(JSON.stringify({ found: false }), { headers: { 'Content-Type': 'application/json' } })
      const r = rows[0]
      return new Response(JSON.stringify({
        found: true,
        clientId: r.client_id,
        redirectUri: r.redirect_uri,
        codeChallenge: r.code_challenge,
        role: r.role,
        scope: r.scope,
        githubId: r.github_id,
        githubLogin: r.github_login,
        resource: r.resource,
      }), { headers: { 'Content-Type': 'application/json' } })
    }

    if (url.pathname === '/code/consume') {
      const rows = this.sql.exec('SELECT * FROM oauth_codes WHERE code_hash = ? AND expires_at > ?', body.codeHash, now).toArray()
      if (!rows.length) return new Response(JSON.stringify({ found: false }), { headers: { 'Content-Type': 'application/json' } })
      const r = rows[0]
      if (r.client_id !== body.clientId || r.redirect_uri !== body.redirectUri ||
          r.code_challenge !== body.codeChallenge || (r.resource || MCP_RESOURCE) !== body.resource) {
        return new Response(JSON.stringify({ found: false }), { headers: { 'Content-Type': 'application/json' } })
      }
      this.sql.exec('DELETE FROM oauth_codes WHERE code_hash = ?', body.codeHash)
      return new Response(
        JSON.stringify({
          found: true,
          clientId: r.client_id,
          redirectUri: r.redirect_uri,
          codeChallenge: r.code_challenge,
          role: r.role,
          scope: r.scope,
          githubId: r.github_id,
          githubLogin: r.github_login,
          resource: r.resource,
        }),
        { headers: { 'Content-Type': 'application/json' } }
      )
    }

    if (url.pathname === '/token/issue') {
      this.sql.exec(
        `INSERT INTO oauth_tokens (
          access_hash, refresh_hash, client_id, role, scope, github_id, github_login, resource, access_expires_at, refresh_expires_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        body.accessHash,
        body.refreshHash,
        body.clientId,
        body.role,
        body.scope,
        body.githubId || null,
        body.githubLogin || null,
        body.resource || MCP_RESOURCE,
        body.accessExpiresAt,
        body.refreshExpiresAt,
        body.createdAt || now
      )
      return new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json' } })
    }

    if (url.pathname === '/token/verify') {
      const rows = this.sql
        .exec('SELECT * FROM oauth_tokens WHERE access_hash = ? AND access_expires_at > ?', body.tokenHash, now)
        .toArray()
      if (!rows.length) return new Response(JSON.stringify({ valid: false }), { headers: { 'Content-Type': 'application/json' } })
      const r = rows[0]
      return new Response(
        JSON.stringify({
          valid: true,
          clientId: r.client_id,
          role: r.role,
          scope: r.scope,
          githubId: r.github_id,
          githubLogin: r.github_login,
          resource: r.resource,
        }),
        { headers: { 'Content-Type': 'application/json' } }
      )
    }

    if (url.pathname === '/token/get-refresh' || url.pathname === '/token/consume-refresh') {
      const rows = this.sql
        .exec('SELECT * FROM oauth_tokens WHERE refresh_hash = ? AND refresh_expires_at > ?', body.refreshHash, now)
        .toArray()
      if (!rows.length) return new Response(JSON.stringify({ found: false }), { headers: { 'Content-Type': 'application/json' } })
      const r = rows[0]
      if (url.pathname === '/token/consume-refresh') {
        if (r.client_id !== body.clientId || (r.resource || MCP_RESOURCE) !== body.resource) {
          return new Response(JSON.stringify({ found: false }), { headers: { 'Content-Type': 'application/json' } })
        }
        this.sql.exec('DELETE FROM oauth_tokens WHERE refresh_hash = ?', body.refreshHash)
      }
      return new Response(
        JSON.stringify({
          found: true,
          clientId: r.client_id,
          role: r.role,
          scope: r.scope,
          githubId: r.github_id,
          githubLogin: r.github_login,
          resource: r.resource,
        }),
        { headers: { 'Content-Type': 'application/json' } }
      )
    }

    if (url.pathname === '/token/revoke') {
      this.sql.exec('DELETE FROM oauth_tokens WHERE access_hash = ? OR refresh_hash = ?', body.tokenHash, body.tokenHash)
      return new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json' } })
    }

    return new Response(JSON.stringify({ error: 'unknown-auth-route' }), { status: 404, headers: { 'Content-Type': 'application/json' } })
  }
}
