function normalizedRoute(value: string): string {
  return value.split(/[?#]/, 1)[0].replace(/^\/+|\/+$/g, '').replace(/\/{2,}/g, '/').toLowerCase()
}

function isPasswordFile(path: string): boolean {
  return path.split('/').some(segment => {
    try {
      return decodeURIComponent(segment).toLowerCase() === '.password'
    } catch {
      return segment.toLowerCase() === '.password'
    }
  })
}

/** Public search results are visible to everyone; protected results require that exact route's token. */
export function isSearchResultVisible(path: string, protectedRoute: string | null, authorizedRoutes: readonly string[]): boolean {
  if (isPasswordFile(path)) return false
  if (!protectedRoute) return true
  const expected = normalizedRoute(protectedRoute)
  return authorizedRoutes.some(route => normalizedRoute(route) === expected)
}
