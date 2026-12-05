import sha256 from 'crypto-js/sha256'
import siteConfig from '../../config/site.config'

function normalizePath(value: string): string {
  return value.split(/[?#]/, 1)[0].replace(/^\/+|\/+$/g, '').replace(/\/{2,}/g, '/')
}

function routeForms(value: string): string[] {
  const normalized = normalizePath(value)
  if (!normalized) return []
  const encoded = normalized
    .split('/')
    .map(segment => {
      try {
        return encodeURIComponent(decodeURIComponent(segment))
      } catch {
        return encodeURIComponent(segment)
      }
    })
    .join('/')
  return Array.from(new Set([normalized, encoded]))
}

function tokenKey(route: string): string {
  return route
}

function encryptToken(token: string): string {
  return sha256(token.trim()).toString()
}

export function getConfiguredProtectedRoutes(): string[] {
  const routes = Array.isArray(siteConfig.protectedRoutes) ? (siteConfig.protectedRoutes as unknown[]) : []
  return routes.filter((route): route is string => typeof route === 'string' && normalizePath(route).length > 0)
}

/** Returns the most-specific protected route matching a path, using component boundaries. */
export function getProtectedRouteForPath(path: string): string | null {
  const normalizedPath = normalizePath(path).toLowerCase()
  if (!normalizedPath) return null

  const matches = getConfiguredProtectedRoutes()
    .map(route => ({ route, forms: routeForms(route).map(form => form.toLowerCase()), length: normalizePath(route).split('/').length }))
    .sort((a, b) => b.length - a.length)

  for (const candidate of matches) {
    if (candidate.forms.some(form => normalizedPath === form || normalizedPath.startsWith(`${form}/`))) return candidate.route
  }
  return null
}

/**
 * Read the user's local password for a protected route and return its SHA-256 token.
 * Malformed localStorage contents are treated as an absent password rather than crashing the page.
 */
function getStoredTokenForRoute(route: string): string | null {
  if (typeof window === 'undefined') return null
  try {
    const storedToken = JSON.parse(window.localStorage.getItem(tokenKey(route)) ?? 'null')
    return typeof storedToken === 'string' && storedToken.length > 0 ? encryptToken(storedToken) : null
  } catch {
    return null
  }
}

export function getStoredToken(path: string): string | null {
  const route = getProtectedRouteForPath(path)
  return route ? getStoredTokenForRoute(route) : null
}

/** Return hashes for every configured route whose password has been stored locally. */
export function getStoredTokens(): Record<string, string> {
  const tokens: Record<string, string> = {}
  for (const route of getConfiguredProtectedRoutes()) {
    const token = getStoredTokenForRoute(route)
    if (token) tokens[route] = token
  }
  return tokens
}

/** Retained for the original Dock UI and Auth component. */
export function matchProtectedRoute(path: string): string {
  return getProtectedRouteForPath(path) ?? ''
}

/** Kept for compatibility with the original OneDrive-index utility API. */
export function compareHashedToken({ odTokenHeader, dotPassword }: { odTokenHeader: string; dotPassword: string }): boolean {
  return /^[a-f0-9]{64}$/i.test(odTokenHeader) && encryptToken(dotPassword) === odTokenHeader.toLowerCase()
}
