const yaml = require('js-yaml') as {
  FAILSAFE_SCHEMA: unknown
  load: (text: string, options: { schema: unknown; json: boolean }) => unknown
}

export const FOLDER_MANIFEST_NAME = 'folder.yaml'
export const MAX_FOLDER_MANIFEST_BYTES = 64 * 1024

export type FolderManifestEntry = {
  fileName: string
  folderPath: string
  virtualPath: string
}

export type FolderAccessLevel = 'public' | 'owner'

export type FolderManifest = {
  entries: FolderManifestEntry[]
  physicalPrefixes: string[]
  folderCreatedAt: Map<string, string>
  access: Map<string, FolderAccessLevel>
  sourceToVirtual: Map<string, string>
  virtualToSource: Map<string, string>
}

export class FolderManifestError extends Error {
  constructor() {
    super('Invalid folder.yaml configuration.')
    this.name = 'FolderManifestError'
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function hasUnsafeSegment(value: string) {
  return !value || value === '.' || value === '..' || value.toLowerCase() === '.password' || /[\u0000-\u001f\u007f]/.test(value)
}

function validateFileName(value: string) {
  if (value === FOLDER_MANIFEST_NAME || value.includes('\\') || value.startsWith('/')) return false
  return value.split('/').every(segment => !hasUnsafeSegment(segment))
}

function validateFolderPath(value: string) {
  if (!value || value.startsWith('/') || value.endsWith('/') || value.includes('\\')) return false
  return value.split('/').every(segment => !hasUnsafeSegment(segment))
}

function isCanonicalUtcTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value
}

export function emptyFolderManifest(): FolderManifest {
  return {
    entries: [],
    physicalPrefixes: [],
    folderCreatedAt: new Map(),
    access: new Map(),
    sourceToVirtual: new Map(),
    virtualToSource: new Map(),
  }
}

export function parseFolderManifest(text: string): FolderManifest {
  if (Buffer.byteLength(text, 'utf8') > MAX_FOLDER_MANIFEST_BYTES) throw new FolderManifestError()

  let document: unknown
  try {
    document = yaml.load(text, { schema: yaml.FAILSAFE_SCHEMA, json: false })
  } catch {
    throw new FolderManifestError()
  }

  if (
    !isRecord(document) ||
    Object.keys(document).some(key => !['files', 'physicalPrefixes', 'folderCreatedAt', 'access'].includes(key))
  ) {
    throw new FolderManifestError()
  }
  const physicalPrefixesValue = document.physicalPrefixes
  if (physicalPrefixesValue !== undefined && (!Array.isArray(physicalPrefixesValue) || physicalPrefixesValue.length > 32)) {
    throw new FolderManifestError()
  }
  const files = document.files
  const manifest = emptyFolderManifest()
  for (const prefix of (physicalPrefixesValue ?? []) as unknown[]) {
    if (typeof prefix !== 'string' || !validateFolderPath(prefix)) throw new FolderManifestError()
    if (manifest.physicalPrefixes.includes(prefix)) throw new FolderManifestError()
    manifest.physicalPrefixes.push(prefix)
  }
  const folderCreatedAtValue = document.folderCreatedAt
  if (folderCreatedAtValue !== undefined && !isRecord(folderCreatedAtValue)) throw new FolderManifestError()
  for (const [folderPath, createdAt] of Object.entries(folderCreatedAtValue ?? {})) {
    if (!validateFolderPath(folderPath) || !isCanonicalUtcTimestamp(createdAt)) throw new FolderManifestError()
    manifest.folderCreatedAt.set(folderPath, createdAt)
  }
  const accessValue = document.access
  if (accessValue !== undefined && !isRecord(accessValue)) throw new FolderManifestError()
  const seenAccessKeys = new Set<string>()
  for (const [folderPath, level] of Object.entries(accessValue ?? {})) {
    if (!validateFolderPath(folderPath) || (level !== 'public' && level !== 'owner')) {
      throw new FolderManifestError()
    }
    const normalizedAccessKey = folderPath.replace(/^\/+|\/+$/g, '').replace(/\/{2,}/g, '/').toLowerCase()
    if (seenAccessKeys.has(normalizedAccessKey)) throw new FolderManifestError()
    seenAccessKeys.add(normalizedAccessKey)
    manifest.access.set(folderPath, level)
  }
  if (files === undefined) return manifest
  if (!isRecord(files)) throw new FolderManifestError()

  for (const [fileName, folderValue] of Object.entries(files)) {
    if (!validateFileName(fileName) || typeof folderValue !== 'string' || !validateFolderPath(folderValue)) {
      throw new FolderManifestError()
    }
    if (fileName.includes('/') && !manifest.physicalPrefixes.some(prefix => fileName.startsWith(`${prefix}/`))) {
      throw new FolderManifestError()
    }
    const displayName = fileName.split('/').pop() as string
    const virtualPath = `${folderValue}/${displayName}`
    if (manifest.virtualToSource.has(virtualPath)) throw new FolderManifestError()
    manifest.entries.push({ fileName, folderPath: folderValue, virtualPath })
    manifest.sourceToVirtual.set(fileName, virtualPath)
    manifest.virtualToSource.set(virtualPath, fileName)
  }

  return manifest
}

export function mappedChildren(manifest: FolderManifest, folderPath: string) {
  const path = folderPath.replace(/^\/+|\/+$/g, '')
  const prefix = path ? `${path}/` : ''
  const folders = new Set<string>()
  const files: FolderManifestEntry[] = []

  for (const entry of manifest.entries) {
    if (entry.folderPath === path) {
      files.push(entry)
      continue
    }
    if (!entry.folderPath.startsWith(prefix) || entry.folderPath === path) continue
    const remainder = entry.folderPath.slice(prefix.length)
    const firstSegment = remainder.split('/')[0]
    if (firstSegment) folders.add(firstSegment)
  }

  return { folders: Array.from(folders).sort((a, b) => a.localeCompare(b)), files }
}

export function virtualPathForSource(manifest: FolderManifest, relativePath: string): string | null {
  if (relativePath === FOLDER_MANIFEST_NAME) return null
  return manifest.sourceToVirtual.get(relativePath) ?? relativePath
}

export function sourceForVirtualPath(manifest: FolderManifest, relativePath: string): string | null {
  if (relativePath === FOLDER_MANIFEST_NAME) return null
  if (!relativePath.includes('/') && manifest.sourceToVirtual.has(relativePath)) return null
  return manifest.virtualToSource.get(relativePath) ?? relativePath
}

export function isMappedDirectory(manifest: FolderManifest, folderPath: string): boolean {
  const path = folderPath.replace(/^\/+|\/+$/g, '')
  if (!path) return false
  return manifest.entries.some(entry => entry.folderPath === path || entry.folderPath.startsWith(`${path}/`))
}

function normalizeAccessPath(value: string): string {
  return value.replace(/^\/+|\/+$/g, '').replace(/\/{2,}/g, '/').toLowerCase()
}

/**
 * Longest-prefix access rule lookup on component boundaries.
 * Unmatched paths default to `public`.
 */
export function getAccessLevelForPath(manifest: FolderManifest, path: string): FolderAccessLevel {
  const normalized = normalizeAccessPath(path)
  if (!normalized || manifest.access.size === 0) return 'public'

  let matchedLength = -1
  let matchedLevel: FolderAccessLevel = 'public'
  manifest.access.forEach((level, rulePath) => {
    const normalizedRule = normalizeAccessPath(rulePath)
    if (!normalizedRule) return
    if (normalized === normalizedRule || normalized.startsWith(`${normalizedRule}/`)) {
      if (normalizedRule.length > matchedLength) {
        matchedLength = normalizedRule.length
        matchedLevel = level
      }
    }
  })
  return matchedLevel
}

/**
 * Returns the strictest access rule covering either the physical source path
 * or its mapped virtual path so restricted files cannot be read via raw keys.
 */
export function getAccessLevelForSourcePath(manifest: FolderManifest, sourcePath: string): FolderAccessLevel {
  const direct = getAccessLevelForPath(manifest, sourcePath)
  if (direct === 'owner') return 'owner'
  const normalizedSource = sourcePath.replace(/^\/+|\/+$/g, '')
  const mappedVirtual = manifest.sourceToVirtual.get(normalizedSource)
  if (mappedVirtual && getAccessLevelForPath(manifest, mappedVirtual) === 'owner') return 'owner'
  return 'public'
}

export function isOwnerOnlyPath(manifest: FolderManifest, path: string): boolean {
  const normalized = path.replace(/^\/+|\/+$/g, '')
  if (getAccessLevelForSourcePath(manifest, normalized) === 'owner') return true
  const mappedSource = manifest.virtualToSource.get(normalized)
  if (mappedSource && getAccessLevelForPath(manifest, mappedSource) === 'owner') return true
  return false
}
