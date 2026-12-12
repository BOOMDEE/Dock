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

export type FolderManifest = {
  entries: FolderManifestEntry[]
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
  return value !== FOLDER_MANIFEST_NAME && !value.includes('/') && !value.includes('\\') && !hasUnsafeSegment(value)
}

function validateFolderPath(value: string) {
  if (!value || value.startsWith('/') || value.endsWith('/') || value.includes('\\')) return false
  return value.split('/').every(segment => !hasUnsafeSegment(segment))
}

export function emptyFolderManifest(): FolderManifest {
  return { entries: [], sourceToVirtual: new Map(), virtualToSource: new Map() }
}

export function parseFolderManifest(text: string): FolderManifest {
  if (Buffer.byteLength(text, 'utf8') > MAX_FOLDER_MANIFEST_BYTES) throw new FolderManifestError()

  let document: unknown
  try {
    document = yaml.load(text, { schema: yaml.FAILSAFE_SCHEMA, json: false })
  } catch {
    throw new FolderManifestError()
  }

  if (!isRecord(document) || Object.keys(document).some(key => key !== 'files')) throw new FolderManifestError()
  const files = document.files
  if (files === undefined) return emptyFolderManifest()
  if (!isRecord(files)) throw new FolderManifestError()

  const manifest = emptyFolderManifest()
  for (const [fileName, folderValue] of Object.entries(files)) {
    if (!validateFileName(fileName) || typeof folderValue !== 'string' || !validateFolderPath(folderValue)) {
      throw new FolderManifestError()
    }
    const virtualPath = `${folderValue}/${fileName}`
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
