import { createHmac, timingSafeEqual } from 'crypto'
import type { NextApiRequest } from 'next'

export const OWNER_SESSION_COOKIE_NAME = 'dock_owner_session'
const DEFAULT_OWNER_GITHUB_ID = '102970970'
const DEFAULT_OWNER_GITHUB_LOGIN = 'BOOMDEE'

export type OwnerSession = {
  sub: string
  login: string
  role: 'owner'
  exp: number
  iat: number
}

function parseCookieHeader(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {}
  if (!header) return cookies
  for (const part of header.split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    const name = part.slice(0, idx).trim()
    const rawValue = part.slice(idx + 1).trim()
    if (!name) continue
    try {
      cookies[name] = decodeURIComponent(rawValue)
    } catch {
      cookies[name] = rawValue
    }
  }
  return cookies
}

function fromBase64Url(value: string): Buffer | null {
  if (!/^[A-Za-z0-9\-_]+$/.test(value)) return null
  try {
    return Buffer.from(value, 'base64url')
  } catch {
    return null
  }
}

export function getOwnerSessionCookie(req: NextApiRequest): string | null {
  const cookies = parseCookieHeader(req.headers.cookie)
  const token = cookies[OWNER_SESSION_COOKIE_NAME]
  return typeof token === 'string' && token.length > 0 && token.length <= 2048 ? token : null
}

export function hasOwnerSessionCookie(req: NextApiRequest): boolean {
  return getOwnerSessionCookie(req) !== null
}

/**
 * Verifies an HMAC-SHA256 signed `dock_owner_session` cookie issued by `dock-mcp`.
 * Format: `<base64url(json_payload)>.<base64url(hmac_sha256_signature)>`
 * Fails closed when `DOCK_SESSION_SECRET` is missing or the GitHub identity does not match the owner.
 */
export function verifyOwnerSessionToken(
  token: string | null | undefined,
  options?: {
    secret?: string
    ownerGithubId?: string
    ownerGithubLogin?: string
    nowSeconds?: number
  }
): OwnerSession | null {
  const secret = options?.secret ?? process.env.DOCK_SESSION_SECRET ?? ''
  if (!secret || secret.length < 16 || !token) return null

  const parts = token.split('.')
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null

  const [payloadB64, sigB64] = parts
  const actualSig = fromBase64Url(sigB64)
  if (!actualSig) return null

  const expectedSig = createHmac('sha256', secret).update(payloadB64, 'utf8').digest()
  if (actualSig.length !== expectedSig.length || !timingSafeEqual(actualSig, expectedSig)) return null

  const payloadBuf = fromBase64Url(payloadB64)
  if (!payloadBuf) return null

  let parsed: unknown
  try {
    parsed = JSON.parse(payloadBuf.toString('utf8'))
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null

  const record = parsed as Record<string, unknown>
  const now = options?.nowSeconds ?? Math.floor(Date.now() / 1000)
  const expectedId = String(options?.ownerGithubId ?? process.env.OWNER_GITHUB_ID ?? DEFAULT_OWNER_GITHUB_ID)
  const expectedLogin = String(
    options?.ownerGithubLogin ?? process.env.OWNER_GITHUB_LOGIN ?? DEFAULT_OWNER_GITHUB_LOGIN
  ).toLowerCase()

  if (record.role !== 'owner') return null
  if (typeof record.sub !== 'string' || record.sub !== expectedId) return null
  if (typeof record.login !== 'string' || record.login.toLowerCase() !== expectedLogin) return null
  if (typeof record.exp !== 'number' || !Number.isFinite(record.exp) || record.exp <= now) return null
  if (typeof record.iat !== 'number' || !Number.isFinite(record.iat) || record.iat > now + 60) return null

  return {
    sub: record.sub,
    login: record.login,
    role: 'owner',
    exp: record.exp,
    iat: record.iat,
  }
}

export function getVerifiedOwnerSession(req: NextApiRequest): OwnerSession | null {
  return verifyOwnerSessionToken(getOwnerSessionCookie(req))
}

export function isOwnerAuthenticated(req: NextApiRequest): boolean {
  return getVerifiedOwnerSession(req) !== null
}
