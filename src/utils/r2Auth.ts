import { GetObjectCommand } from '@aws-sdk/client-s3'
import { createHash, timingSafeEqual } from 'crypto'
import type { NextApiRequest, NextApiResponse } from 'next'
import siteConfig from '../../config/site.config'
import { isOwnerOnlyPath, type FolderManifest } from './folderManifest'
import { getProtectedRouteForPath } from './protectedRouteHandler'
import { isSearchResultVisible } from './searchVisibility'
import { getR2ServerConfig, setPublicReadHeaders } from './r2Server'
import { loadFolderManifest } from './r2Compat'
import { hasOwnerSessionCookie, isOwnerAuthenticated } from './ownerSession'

const MAX_PASSWORD_FILE_BYTES = 4096

export type R2AuthResult = {
  allowed: boolean
  protected: boolean
  isOwner?: boolean
  authRequired?: 'password' | 'github_owner'
  status?: 401 | 404 | 503
}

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

export function isFolderYamlPath(path: string): boolean {
  return normalizedPath(path).split('/').some(segment => {
    try {
      return decodeURIComponent(segment).toLowerCase() === 'folder.yaml'
    } catch {
      return segment.toLowerCase() === 'folder.yaml'
    }
  })
}

/**
 * A path is visible only when it is public, or belongs to the exact protected route
 * that the current request has already authenticated. More-specific nested routes
 * require their own password and are hidden from parent listings.
 */
export function isVisibleWithinAuthorizedRoute(
  path: string,
  currentPath: string,
  options?: { manifest?: FolderManifest; isOwner?: boolean }
): boolean {
  if (isPasswordFilePath(path) || isFolderYamlPath(path)) return false
  if (options?.manifest && !options.isOwner && isOwnerOnlyPath(options.manifest, path)) {
    return false
  }
  const objectRoute = getProtectedRouteForPath(path)
  if (!objectRoute) return true
  const currentRoute = getProtectedRouteForPath(currentPath)
  return Boolean(currentRoute && normalizedPath(currentRoute).toLowerCase() === normalizedPath(objectRoute).toLowerCase())
}

export function isVisibleToSearch(
  path: string,
  authorizedRoutes: readonly string[],
  options?: { manifest?: FolderManifest; isOwner?: boolean }
): boolean {
  if (isFolderYamlPath(path)) return false
  if (options?.manifest && !options.isOwner && isOwnerOnlyPath(options.manifest, path)) {
    return false
  }
  return isSearchResultVisible(path, getProtectedRouteForPath(path), authorizedRoutes)
}

export function getR2RequestToken(req: NextApiRequest): string | null {
  const header = req.headers['od-protected-token']
  if (typeof header === 'string' && header.length <= 128) return header
  const query = req.query.odpt
  return typeof query === 'string' && query.length <= 128 ? query : null
}

export function setR2AuthCacheHeaders(
  res: NextApiResponse,
  protectedPath: boolean,
  token: string | null,
  req?: NextApiRequest
) {
  const hasOwnerCookie = req ? hasOwnerSessionCookie(req) : false
  if (protectedPath || token || hasOwnerCookie) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Vary', 'Cookie, Authorization, od-protected-token')
  } else {
    setPublicReadHeaders(res)
  }
}

export function authErrorBody(authorization: R2AuthResult) {
  if (authorization.authRequired === 'github_owner') {
    return { error: 'GitHub sign-in required.', authRequired: 'github_owner' as const }
  }
  if (authorization.status === 401) {
    return { error: 'Password required.', authRequired: 'password' as const }
  }
  return { error: 'Object not found.' }
}

function isExpectedHash(token: string | null): token is string {
  return typeof token === 'string' && /^[a-f0-9]{64}$/i.test(token)
}

async function bodyToBoundedString(body: unknown, contentLength?: number): Promise<string | null> {
  if (
    !body ||
    (typeof contentLength === 'number' &&
      (!Number.isSafeInteger(contentLength) || contentLength < 0 || contentLength > MAX_PASSWORD_FILE_BYTES))
  ) {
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

/**
 * Server-side authorization checking `folder.yaml` owner access rules AND legacy `.password` routes.
 * Public R2 paths never require a token.
 */
export async function authorizeR2Path(
  path: string,
  token: string | null,
  options?: { req?: NextApiRequest; manifest?: FolderManifest; isOwner?: boolean }
): Promise<R2AuthResult> {
  if (isPasswordFilePath(path) || isFolderYamlPath(path)) return { allowed: false, protected: true, status: 404 }

  const ownerOk = options?.isOwner ?? (options?.req ? isOwnerAuthenticated(options.req) : false)

  let manifest = options?.manifest
  if (!manifest) {
    try {
      const config = getR2ServerConfig()
      manifest = await loadFolderManifest(config)
    } catch {
      return { allowed: false, protected: true, status: 503 }
    }
  }

  if (isOwnerOnlyPath(manifest, path)) {
    return ownerOk
      ? { allowed: true, protected: true, isOwner: true }
      : { allowed: false, protected: true, isOwner: false, authRequired: 'github_owner', status: 401 }
  }

  const route = getProtectedRouteForPath(path)
  if (!route) return { allowed: true, protected: false, isOwner: ownerOk }
  if (!isExpectedHash(token)) {
    return { allowed: false, protected: true, isOwner: ownerOk, authRequired: 'password', status: 401 }
  }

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
      ? { allowed: true, protected: true, isOwner: ownerOk }
      : { allowed: false, protected: true, isOwner: ownerOk, authRequired: 'password', status: 401 }
  } catch (error) {
    const name = error instanceof Error ? error.name : ''
    if (name === 'NoSuchKey' || name === 'NotFound' || name === 'NoSuchObject') {
      return { allowed: false, protected: true, status: 404 }
    }
    return { allowed: false, protected: true, status: 503 }
  }
}

export function protectedRoutesConfigured(): boolean {
  return (
    Array.isArray(siteConfig.protectedRoutes) &&
    siteConfig.protectedRoutes.some((route: unknown) => typeof route === 'string' && route.trim().length > 0)
  )
}
