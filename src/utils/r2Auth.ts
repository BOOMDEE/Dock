import { GetObjectCommand } from '@aws-sdk/client-s3'
import { createHash, timingSafeEqual } from 'crypto'
import type { NextApiRequest, NextApiResponse } from 'next'
import siteConfig from '../../config/site.config'
import { getProtectedRouteForPath } from './protectedRouteHandler'
import { isSearchResultVisible } from './searchVisibility'
import { getR2ServerConfig, setPublicReadHeaders } from './r2Server'

const MAX_PASSWORD_FILE_BYTES = 4096

export type R2AuthResult = { allowed: boolean; protected: boolean; status?: 401 | 404 | 503 }

function normalizedPath(value: string): string {
  return value.split(/[?#]/, 1)[0].replace(/^\/+|\/+$/g, '').replace(/\/{2,}/g, '/')
}

function decodeConfiguredRoute(route: string): string {
  return normalizedPath(route)
    .split('/')
    .filter(Boolean)
    .map(segment => {
      try {
        return decodeURIComponent(segment)
      } catch {
        return segment
      }
    })
    .join('/')
}

export function isPasswordFilePath(path: string): boolean {
  return normalizedPath(path).split('/').some(segment => {
    try {
      return decodeURIComponent(segment).toLowerCase() === '.password'
    } catch {
      return segment.toLowerCase() === '.password'
    }
  })
}

/**
 * A path is visible only when it is public, or belongs to the exact protected route
 * that the current request has already authenticated. More-specific nested routes
 * require their own password and are hidden from parent listings.
 */
export function isVisibleWithinAuthorizedRoute(path: string, currentPath: string): boolean {
  if (isPasswordFilePath(path)) return false
  const objectRoute = getProtectedRouteForPath(path)
  if (!objectRoute) return true
  const currentRoute = getProtectedRouteForPath(currentPath)
  return Boolean(currentRoute && normalizedPath(currentRoute).toLowerCase() === normalizedPath(objectRoute).toLowerCase())
}

export function isVisibleToSearch(path: string, authorizedRoutes: readonly string[]): boolean {
  return isSearchResultVisible(path, getProtectedRouteForPath(path), authorizedRoutes)
}

export function getR2RequestToken(req: NextApiRequest): string | null {
  const header = req.headers['od-protected-token']
  if (typeof header === 'string' && header.length <= 128) return header
  const query = req.query.odpt
  return typeof query === 'string' && query.length <= 128 ? query : null
}

export function setR2AuthCacheHeaders(res: NextApiResponse, protectedPath: boolean, token: string | null) {
  if (protectedPath || token) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0')
    res.setHeader('Referrer-Policy', 'no-referrer')
  } else {
    setPublicReadHeaders(res)
  }
}

function isExpectedHash(token: string | null): token is string {
  return typeof token === 'string' && /^[a-f0-9]{64}$/i.test(token)
}

async function bodyToBoundedString(body: unknown, contentLength?: number): Promise<string | null> {
  if (!body || (typeof contentLength === 'number' && (!Number.isSafeInteger(contentLength) || contentLength < 0 || contentLength > MAX_PASSWORD_FILE_BYTES))) {
    const destroyable = body as { destroy?: () => void } | null
    destroyable?.destroy?.()
    return null
  }
  const chunks: Buffer[] = []
  let total = 0
  try {
    for await (const value of body as AsyncIterable<Uint8Array | string>) {
      const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value)
      total += chunk.byteLength
      if (total > MAX_PASSWORD_FILE_BYTES) {
        const destroyable = body as { destroy?: () => void }
        destroyable.destroy?.()
        return null
      }
      chunks.push(chunk)
    }
    return Buffer.concat(chunks).toString('utf8')
  } catch {
    return null
  }
}

function tokenMatches(token: string, password: string): boolean {
  const expected = createHash('sha256').update(password.trim(), 'utf8').digest()
  const actual = Buffer.from(token, 'hex')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

/** Server-side `.password` verification. Public R2 paths never require a token. */
export async function authorizeR2Path(path: string, token: string | null): Promise<R2AuthResult> {
  if (isPasswordFilePath(path)) return { allowed: false, protected: true, status: 404 }
  const route = getProtectedRouteForPath(path)
  if (!route) return { allowed: true, protected: false }
  if (!isExpectedHash(token)) return { allowed: false, protected: true, status: 401 }

  let config
  try {
    config = getR2ServerConfig()
  } catch {
    return { allowed: false, protected: true, status: 503 }
  }
  const routePath = decodeConfiguredRoute(route)
  const passwordKey = `${config.rootPrefix}${routePath ? `${routePath}/` : ''}.password`
  try {
    const response = await config.client.send(new GetObjectCommand({ Bucket: config.bucket, Key: passwordKey }))
    const password = await bodyToBoundedString(response.Body, response.ContentLength)
    if (password === null || password.trim().length === 0) return { allowed: false, protected: true, status: 503 }
    return tokenMatches(token, password)
      ? { allowed: true, protected: true }
      : { allowed: false, protected: true, status: 401 }
  } catch (error) {
    const name = error instanceof Error ? error.name : ''
    if (name === 'NoSuchKey' || name === 'NotFound' || name === 'NoSuchObject') {
      return { allowed: false, protected: true, status: 404 }
    }
    return { allowed: false, protected: true, status: 503 }
  }
}

export function protectedRoutesConfigured(): boolean {
  return Array.isArray(siteConfig.protectedRoutes) && siteConfig.protectedRoutes.some((route: unknown) => typeof route === 'string' && route.trim().length > 0)
}
