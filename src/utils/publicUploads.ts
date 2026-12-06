export type PublicUploadItem = {
  key: string
  name: string
  size: number
  lastModified: string | null
  downloadPath: string
}

export type PublicUploadsPage = {
  items: PublicUploadItem[]
  nextCursor: string | null
}

export function publicUploadsUrl(cursor?: string | null): string {
  if (!cursor) return '/api/upload/list'
  const params = new URLSearchParams({ cursor })
  return `/api/upload/list?${params.toString()}`
}

export async function fetchPublicUploadsPage(cursor: string | null, fetcher: typeof fetch = fetch): Promise<PublicUploadsPage> {
  const response = await fetcher(publicUploadsUrl(cursor))
  if (!response.ok) throw new Error('暂时无法读取普通上传。')
  return parsePublicUploadsPage(await response.json())
}

export function uniquePublicUploadItems(items: PublicUploadItem[], existing: PublicUploadItem[] = []): PublicUploadItem[] {
  const seen = new Set(existing.map(item => item.key))
  return items.filter(item => {
    if (!item || typeof item.key !== 'string' || seen.has(item.key)) return false
    seen.add(item.key)
    return true
  })
}

export function parsePublicUploadsPage(value: unknown): PublicUploadsPage {
  if (!value || typeof value !== 'object') return { items: [], nextCursor: null }
  const data = value as { items?: unknown; nextCursor?: unknown }
  const items = Array.isArray(data.items) ? data.items.filter(isPublicUploadItem) : []
  const nextCursor = typeof data.nextCursor === 'string' && data.nextCursor.length > 0 ? data.nextCursor : null
  return { items: uniquePublicUploadItems(items), nextCursor }
}

function isPublicUploadItem(value: unknown): value is PublicUploadItem {
  if (!value || typeof value !== 'object') return false
  const item = value as Partial<PublicUploadItem>
  return typeof item.key === 'string' && typeof item.name === 'string' && typeof item.size === 'number' && typeof item.downloadPath === 'string'
}
