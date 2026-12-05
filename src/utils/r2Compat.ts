import { GetObjectCommand, HeadObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3'
import { getR2ServerConfig, makeScopedPrefix, normalizeRelativePrefix } from './r2Server'

// Next.js has already decoded query parameters once; decoding again corrupts literal '%' and encoded names.
export function cleanPath(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter(Boolean)
    .join('/')
}

// Directory listing prefixes always end in '/', preventing `a` from matching `ab`.
export function keyForPath(path: string, rootPrefix: string): string {
  return makeScopedPrefix(normalizeRelativePrefix(path), rootPrefix)
}

// Object keys are exact keys and must not receive the directory separator suffix.
export function keyForObjectPath(path: string, rootPrefix: string): string {
  const relative = cleanPath(path)
  return `${rootPrefix}${relative}`
}

export function publicUrlForPath(path: string): string {
  return `/api/raw?path=${encodeURIComponent('/' + cleanPath(path))}`
}

export function itemForFile(key: string, rootPrefix: string, size = 0, modified?: Date | null) {
  const path = key.slice(rootPrefix.length)
  return {
    id: path,
    name: path.split('/').pop() || path,
    size,
    lastModifiedDateTime: modified?.toISOString() ?? new Date(0).toISOString(),
    file: { mimeType: 'application/octet-stream' },
    '@microsoft.graph.downloadUrl': publicUrlForPath(path),
  }
}

type ListedObject = { Key?: string; Size?: number; LastModified?: Date }

// One ListObjectsV2 page. Callers that need complete search/item scans use listAllObjectsFully.
export async function listAllObjects(path: string, continuationToken?: string) {
  const config = getR2ServerConfig()
  const prefix = keyForPath(path, config.rootPrefix)
  const page = await config.client.send(
    new ListObjectsV2Command({
      Bucket: config.bucket,
      Prefix: prefix,
      ...(continuationToken ? { ContinuationToken: continuationToken } : {}),
    })
  )
  return {
    config,
    prefix,
    objects: (page.Contents ?? []) as ListedObject[],
    next: page.IsTruncated ? page.NextContinuationToken : undefined,
  }
}

export async function listAllObjectsFully(path: string) {
  const first = await listAllObjects(path)
  const objects = [...first.objects]
  let next = first.next
  while (next) {
    const page = await listAllObjects(path, next)
    objects.push(...page.objects)
    next = page.next
  }
  return { ...first, objects, next: undefined }
}

export async function getObjectForPath(path: string, range?: string) {
  const config = getR2ServerConfig()
  const key = keyForObjectPath(path, config.rootPrefix)
  return {
    config,
    key,
    object: await config.client.send(
      new GetObjectCommand({ Bucket: config.bucket, Key: key, ...(range ? { Range: range } : {}) })
    ),
  }
}

export async function headObjectForPath(path: string) {
  const config = getR2ServerConfig()
  const key = keyForObjectPath(path, config.rootPrefix)
  return {
    config,
    key,
    object: await config.client.send(new HeadObjectCommand({ Bucket: config.bucket, Key: key })),
  }
}
