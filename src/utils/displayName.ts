/**
 * Decode a URL path for presentation without changing the path used for navigation.
 * Malformed percent sequences are kept as-is instead of breaking search/breadcrumb UI.
 */
export function decodePathForDisplay(path: string): string {
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

/**
 * Hide only the final file extension in the UI. Names, URLs and download paths are
 * never passed through this helper. Dotfiles and a trailing dot are kept intact.
 */
export function getDisplayName(name: string, folder = false): string {
  if (folder) return name
  const lastDot = name.lastIndexOf('.')
  if (lastDot <= 0 || lastDot === name.length - 1) return name
  return name.slice(0, lastDot)
}

/**
 * Render a path for text-only UI while preserving every path segment and separator.
 * The final segment is shortened only when the caller knows the path identifies a file.
 */
export function getDisplayPath(path: string, finalSegmentIsFile = false): string {
  const segments = path.split('/').map(decodePathForDisplay)
  if (finalSegmentIsFile && segments.length > 0) {
    const last = segments.length - 1
    segments[last] = getDisplayName(segments[last])
  }
  return segments.join('/')
}
