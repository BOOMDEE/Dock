import { GetObjectCommand, HeadObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3'
import { getR2ServerConfig, makeScopedPrefix, normalizeRelativePrefix, type R2ServerConfig } from './r2Server'
import {
  emptyFolderManifest,
  isOwnerOnlyPath,
  MAX_FOLDER_MANIFEST_BYTES,
  parseFolderManifest,
  sourceForVirtualPath,
  virtualPathForSource,
  type FolderManifest,
} from './folderManifest'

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

// Cross-prefix sources are opt-in in folder.yaml; legacy sources remain under R2_ROOT_PREFIX.
export function keyForManifestSource(sourcePath: string, manifest: FolderManifest, config: R2ServerConfig): string {
  const relative = cleanPath(sourcePath)
  const isExternal = manifest.physicalPrefixes.some(prefix => relative === prefix || relative.startsWith(`${prefix}/`))
  return isExternal ? relative : keyForObjectPath(relative, config.rootPrefix)
}

export function publicUrlForPath(path: string): string {
  return `/api/raw?path=${encodeURIComponent('/' + cleanPath(path))}`
}

export function itemForFile(key: string, rootPrefix: string, size = 0, modified?: Date | null, displayPath?: string) {
  const path = displayPath ?? key.slice(rootPrefix.length)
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

function isNotFoundError(error: unknown) {
  const value = error as { name?: string; $metadata?: { httpStatusCode?: number } } | null
  return value?.$metadata?.httpStatusCode === 404 || ['NoSuchKey', 'NotFound', 'NoSuchObject'].includes(value?.name ?? '')
}

async function boundedBodyToString(body: unknown, contentLength?: number): Promise<string> {
  if (!body || (typeof contentLength === 'number' && (!Number.isSafeInteger(contentLength) || contentLength < 0 || contentLength > MAX_FOLDER_MANIFEST_BYTES))) {
    ;(body as { destroy?: () => void } | null)?.destroy?.()
    throw new Error('Invalid folder.yaml configuration.')
  }

  const chunks: Buffer[] = []
  let total = 0
  for await (const value of body as AsyncIterable<Uint8Array | string>) {
    const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value)
    total += chunk.byteLength
    if (total > MAX_FOLDER_MANIFEST_BYTES) {
      ;(body as { destroy?: () => void }).destroy?.()
      throw new Error('Invalid folder.yaml configuration.')
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

export async function loadFolderManifest(config: R2ServerConfig = getR2ServerConfig()): Promise<FolderManifest> {
  try {
    const response = await config.client.send(new GetObjectCommand({ Bucket: config.bucket, Key: `${config.rootPrefix}folder.yaml` }))
    return parseFolderManifest(await boundedBodyToString(response.Body, response.ContentLength))
  } catch (error) {
    if (isNotFoundError(error)) return emptyFolderManifest()
    throw error
  }
}

export async function headPhysicalObjectForPath(path: string, config: R2ServerConfig = getR2ServerConfig()) {
  const key = keyForObjectPath(path, config.rootPrefix)
  return {
    config,
    key,
    object: await config.client.send(new HeadObjectCommand({ Bucket: config.bucket, Key: key })),
  }
}

export async function headManifestSource(sourcePath: string, manifest: FolderManifest, config: R2ServerConfig) {
  const key = keyForManifestSource(sourcePath, manifest, config)
  return { config, key, object: await config.client.send(new HeadObjectCommand({ Bucket: config.bucket, Key: key })) }
}

async function resolveStoragePath(path: string, config: R2ServerConfig) {
  const relativePath = cleanPath(path)
  const manifest = await loadFolderManifest(config)
  return { manifest, storagePath: sourceForVirtualPath(manifest, relativePath) }
}

export function keyForResolvedPath(requestPath: string, storagePath: string, manifest: FolderManifest, config: R2ServerConfig) {
  const relativePath = cleanPath(requestPath)
  return manifest.virtualToSource.has(relativePath)
    ? keyForManifestSource(storagePath, manifest, config)
    : keyForObjectPath(storagePath, config.rootPrefix)
}

export async function listAllObjects(path: string, continuationToken?: string, config: R2ServerConfig = getR2ServerConfig()) {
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

export async function listAllObjectsFully(path: string, config: R2ServerConfig = getR2ServerConfig()) {
  const first = await listAllObjects(path, undefined, config)
  const objects = [...first.objects]
  let next = first.next
  while (next) {
    const page = await listAllObjects(path, next, config)
    objects.push(...page.objects)
    next = page.next
  }
  return { ...first, objects, next: undefined }
}

export async function folderMetadataForPath(
  folderPath: string,
  manifest: FolderManifest,
  config: R2ServerConfig,
  options?: { includeOwnerOnly?: boolean }
) {
  const includeOwnerOnly = options?.includeOwnerOnly ?? false
  const path = cleanPath(folderPath)
  const virtualPrefix = `${path}/`
  const listing = await listAllObjectsFully(path, config)
  const children = new Set<string>()
  let size = 0
  let latestFileModified: Date | undefined
  let latestMarkerModified: Date | undefined

  const addModified = (modified: Date | undefined, marker = false) => {
    if (!modified || !Number.isFinite(modified.getTime())) return
    const current = marker ? latestMarkerModified : latestFileModified
    if (!current || modified > current) {
      if (marker) latestMarkerModified = modified
      else latestFileModified = modified
    }
  }

  for (const object of listing.objects) {
    if (!object.Key || !object.Key.startsWith(listing.prefix)) continue
    const relativePath = object.Key.slice(listing.prefix.length).replace(/\/+$/, '')
    if (!relativePath) {
      addModified(object.LastModified, true)
      continue
    }
    const sourcePath = object.Key.slice(config.rootPrefix.length)
    if (sourcePath === 'folder.yaml' || manifest.sourceToVirtual.has(sourcePath)) continue
    const firstSegment = relativePath.split('/')[0]
    const immediateChildPath = path ? `${path}/${firstSegment}` : firstSegment
    if (
      !includeOwnerOnly &&
      (isOwnerOnlyPath(manifest, sourcePath) || (relativePath.includes('/') && isOwnerOnlyPath(manifest, immediateChildPath)))
    ) {
      continue
    }
    children.add(firstSegment)
    if (object.Key.endsWith('/')) addModified(object.LastModified, true)
    else {
      size += object.Size ?? 0
      addModified(object.LastModified)
    }
  }

  const mappedEntries = manifest.entries.filter(
    entry => {
      if (!entry.virtualPath.startsWith(virtualPrefix)) return false
      if (includeOwnerOnly) return true
      const relativePath = entry.virtualPath.slice(virtualPrefix.length)
      const firstSegment = relativePath.split('/')[0]
      const immediateChildPath = path ? `${path}/${firstSegment}` : firstSegment
      return (
        !isOwnerOnlyPath(manifest, entry.virtualPath) &&
        !(relativePath.includes('/') && isOwnerOnlyPath(manifest, immediateChildPath))
      )
    }
  )
  for (let index = 0; index < mappedEntries.length; index += 8) {
    const batch = await Promise.all(
      mappedEntries.slice(index, index + 8).map(async entry => {
        try {
          const { object } = await headManifestSource(entry.fileName, manifest, config)
          return { entry, size: object.ContentLength ?? 0, modified: object.LastModified }
        } catch (error) {
          if (isNotFoundError(error)) return null
          throw error
        }
      })
    )
    for (const item of batch) {
      if (!item) continue
      const relativePath = item.entry.virtualPath.slice(virtualPrefix.length)
      children.add(relativePath.split('/')[0])
      size += item.size
      addModified(item.modified)
    }
  }

  return {
    size,
    childCount: children.size,
    lastModifiedDateTime: (latestFileModified ?? latestMarkerModified)?.toISOString() ?? '',
    // R2 exposes last-modified time, not an immutable creation time. Only explicit manifest records are authoritative.
    createdAt: manifest.folderCreatedAt.get(path) ?? null,
  }
}

export async function getObjectForPath(path: string, range?: string, ifMatch?: string, config: R2ServerConfig = getR2ServerConfig()) {
  const { manifest, storagePath } = await resolveStoragePath(path, config)
  if (!storagePath) throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' })
  const key = keyForResolvedPath(path, storagePath, manifest, config)
  return {
    config,
    key,
    displayPath: cleanPath(path),
    manifest,
    object: await config.client.send(
      new GetObjectCommand({ Bucket: config.bucket, Key: key, ...(range ? { Range: range } : {}), ...(ifMatch ? { IfMatch: ifMatch } : {}) })
    ),
  }
}

export function rangeFailureStatus(error: unknown): 412 | 416 | undefined {
  const status = (error as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode
  return status === 412 || status === 416 ? status : undefined
}

export async function headObjectForPath(path: string) {
  const config = getR2ServerConfig()
  const { manifest, storagePath } = await resolveStoragePath(path, config)
  if (!storagePath) throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' })
  const key = keyForResolvedPath(path, storagePath, manifest, config)
  return {
    config,
    key,
    displayPath: cleanPath(path),
    manifest,
    object: await config.client.send(new HeadObjectCommand({ Bucket: config.bucket, Key: key })),
  }
}

export function getVirtualPathForSource(manifest: FolderManifest, relativePath: string): string | null {
  return virtualPathForSource(manifest, relativePath)
}

export { isNotFoundError }
