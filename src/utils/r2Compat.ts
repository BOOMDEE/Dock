import { GetObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3'
import { getR2ServerConfig, makeScopedPrefix, normalizeRelativePrefix } from './r2Server'

export function cleanPath(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean).map(decodeURIComponent).join('/')
}

export function keyForPath(path: string, rootPrefix: string): string {
  return makeScopedPrefix(normalizeRelativePrefix(path), rootPrefix)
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

export async function listAllObjects(path: string, continuationToken?: string) {
  const config = getR2ServerConfig()
  const prefix = keyForPath(path, config.rootPrefix)
  const objects: Array<{ Key?: string; Size?: number; LastModified?: Date }> = []
  let token: string | undefined
  do {
    const page = await config.client.send(
      new ListObjectsV2Command({
        Bucket: config.bucket,
        Prefix: prefix,
        ...(token ? { ContinuationToken: token } : {}),
        ...(continuationToken ? { ContinuationToken: continuationToken } : {}),
      })
    )
    objects.push(...(page.Contents ?? []))
    token = continuationToken ? undefined : page.IsTruncated ? page.NextContinuationToken : undefined
    if (continuationToken) return { config, prefix, objects, next: page.IsTruncated ? page.NextContinuationToken : undefined }
  } while (token)
  return { config, prefix, objects, next: undefined }
}

export async function getObjectForPath(path: string, range?: string) {
  const config = getR2ServerConfig()
  const key = keyForPath(path, config.rootPrefix)
  return {
    config,
    key,
    object: await config.client.send(new GetObjectCommand({ Bucket: config.bucket, Key: key, ...(range ? { Range: range } : {}) })),
  }
}
