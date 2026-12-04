import { createHmac, createHash, timingSafeEqual } from 'crypto'
import type { NextApiRequest, NextApiResponse } from 'next'
import { S3Client } from '@aws-sdk/client-s3'

const SESSION_COOKIE = 'dock_r2_session'
const SESSION_MAX_AGE_SECONDS = 12 * 60 * 60

export class R2NotConfiguredError extends Error {
  constructor() {
    super('R2 is not configured.')
    this.name = 'R2NotConfiguredError'
  }
}

export type R2ServerConfig = {
  client: S3Client
  bucket: string
  browserPassword: string
  sessionSecret: string
  rootPrefix: string
}

let cachedClient: { fingerprint: string; client: S3Client } | null = null

export function getR2ServerConfig(): R2ServerConfig {
  const accountId = process.env.R2_ACCOUNT_ID?.trim() ?? ''
  const endpointOverride = process.env.R2_ENDPOINT?.trim() ?? ''
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim() ?? ''
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim() ?? ''
  const bucket = process.env.R2_BUCKET?.trim() ?? ''
  const browserPassword = process.env.R2_BROWSER_PASSWORD ?? ''
  const sessionSecret = process.env.R2_SESSION_SECRET || browserPassword
  const region = process.env.R2_REGION?.trim() || 'auto'
  const rootFolder = (process.env.R2_ROOT_PREFIX ?? '').trim().replace(/^\/+|\/+$/g, '')

  if (!bucket || !accessKeyId || !secretAccessKey || !browserPassword || !sessionSecret) {
    throw new R2NotConfiguredError()
  }

  const endpoint = endpointOverride || (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '')
  if (!endpoint) throw new R2NotConfiguredError()

  let parsedEndpoint: URL
  try {
    parsedEndpoint = new URL(endpoint)
  } catch {
    throw new R2NotConfiguredError()
  }
  if (parsedEndpoint.protocol !== 'https:') throw new R2NotConfiguredError()

  if (rootFolder.split('/').some(part => part === '.' || part === '..' || part.includes('\0'))) {
    throw new R2NotConfiguredError()
  }
  const rootPrefix = rootFolder ? `${rootFolder}/` : ''
  const fingerprint = [endpoint, region, accessKeyId, secretAccessKey].join('\u0000')
  if (!cachedClient || cachedClient.fingerprint !== fingerprint) {
    cachedClient = {
      fingerprint,
      client: new S3Client({
        region,
        endpoint,
        credentials: { accessKeyId, secretAccessKey },
      }),
    }
  }

  return { client: cachedClient.client, bucket, browserPassword, sessionSecret, rootPrefix }
}

export function normalizeRelativePrefix(value: unknown): string {
  if (value === undefined || value === null || value === '') return ''
  if (typeof value !== 'string' || value.length > 1024 || value.includes('\0')) {
    throw new Error('Invalid prefix.')
  }

  const relative = value.replace(/^\/+/, '')
  const parts = relative.split('/').filter(Boolean)
  if (parts.some(part => part === '.' || part === '..')) throw new Error('Invalid prefix.')
  return parts.length ? `${parts.join('/')}/` : ''
}

export function makeScopedPrefix(relativePrefix: string, rootPrefix: string): string {
  return `${rootPrefix}${relativePrefix}`
}

export function isAllowedObjectKey(key: unknown, rootPrefix: string): key is string {
  return (
    typeof key === 'string' &&
    key.length > 0 &&
    key.length <= 1024 &&
    !key.includes('\0') &&
    !key.endsWith('/') &&
    (!rootPrefix || key.startsWith(rootPrefix))
  )
}

function safeEqual(left: string, right: string): boolean {
  const leftHash = createHash('sha256').update(left).digest()
  const rightHash = createHash('sha256').update(right).digest()
  return timingSafeEqual(leftHash, rightHash)
}

function signPayload(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url')
}

function readCookie(req: NextApiRequest, name: string): string | undefined {
  const cookieHeader = req.headers.cookie
  if (!cookieHeader) return undefined

  for (const part of cookieHeader.split(';')) {
    const [rawName, ...rawValue] = part.trim().split('=')
    if (rawName === name) {
      const value = rawValue.join('=')
      try {
        return decodeURIComponent(value)
      } catch {
        return value
      }
    }
  }
  return undefined
}

function setSessionCookie(req: NextApiRequest, res: NextApiResponse, value: string, maxAge: number) {
  const secure = process.env.NODE_ENV === 'production' || req.headers['x-forwarded-proto'] === 'https'
  const flags = [`${SESSION_COOKIE}=${encodeURIComponent(value)}`, 'Path=/api/r2/', 'HttpOnly', 'SameSite=Strict']
  if (secure) flags.push('Secure')
  flags.push(`Max-Age=${maxAge}`)
  res.setHeader('Set-Cookie', flags.join('; '))
  res.setHeader('Cache-Control', 'no-store, private')
  res.setHeader('Vary', 'Cookie')
}

export function createR2Session(req: NextApiRequest, res: NextApiResponse, secret: string) {
  const expiresAt = Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SECONDS
  const payload = Buffer.from(String(expiresAt)).toString('base64url')
  setSessionCookie(req, res, `${payload}.${signPayload(payload, secret)}`, SESSION_MAX_AGE_SECONDS)
}

export function clearR2Session(req: NextApiRequest, res: NextApiResponse) {
  setSessionCookie(req, res, '', 0)
}

export function hasValidR2Session(req: NextApiRequest, secret: string): boolean {
  const token = readCookie(req, SESSION_COOKIE)
  if (!token) return false

  const [payload, signature, extra] = token.split('.')
  if (!payload || !signature || extra) return false

  let expiresAt: number
  try {
    expiresAt = Number(Buffer.from(payload, 'base64url').toString('utf8'))
  } catch {
    return false
  }
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= Math.floor(Date.now() / 1000)) return false

  return safeEqual(signature, signPayload(payload, secret))
}

export function sameSecret(candidate: string, expected: string): boolean {
  return safeEqual(candidate, expected)
}
