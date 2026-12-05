import { getReadablePath } from './getReadablePath'

export type PathQueryOptions = {
  /** Percent-encode the entire object path, including its slash separators. */
  encodedPath?: boolean
}

/**
 * Convert a Next.js URL pathname into the original object path exactly once.
 * Callers pass a URL-encoded route path (for example router.asPath), not an R2 key.
 */
export function decodeRoutePath(routePath: string): string {
  const pathname = routePath.split(/[?#]/, 1)[0]
  return pathname
    .split('/')
    .map(segment => {
      try {
        return decodeURIComponent(segment)
      } catch {
        return segment
      }
    })
    .join('/')
}

/** Normalize URL-like resource segments while preserving encoded separators. */
export function encodeUrlPathSegments(path: string): string {
  return path
    .split('/')
    .map(segment => {
      try {
        return encodeURIComponent(decodeURIComponent(segment))
      } catch {
        return encodeURIComponent(segment)
      }
    })
    .join('/')
}

/**
 * Build an API URL whose `path` query resolves to the exact object path after
 * Next.js parses the query. The readable form preserves the original URL path's
 * safe escapes; URLSearchParams must not be applied to that already-encoded form.
 */
export function buildPathApiUrl(
  endpoint: string,
  routePath: string,
  query: Record<string, string | undefined> = {},
  options: PathQueryOptions = {}
): string {
  const pathname = routePath.split(/[?#]/, 1)[0]
  const params = new URLSearchParams()

  if (options.encodedPath) {
    params.set('path', decodeRoutePath(pathname))
  } else {
    let readablePath: string
    try {
      readablePath = getReadablePath(pathname)
    } catch {
      readablePath = decodeRoutePath(pathname)
        .split('/')
        .map(segment => encodeURIComponent(segment))
        .join('/')
    }
    const extras = Object.entries(query)
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
      .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    return `${endpoint}?path=${readablePath}${extras.length ? `&${extras.join('&')}` : ''}`
  }

  for (const [key, value] of Object.entries(query)) {
    if (typeof value === 'string') params.set(key, value)
  }
  return `${endpoint}?${params.toString()}`
}
