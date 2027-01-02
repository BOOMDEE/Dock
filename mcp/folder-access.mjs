export const FOLDER_MANIFEST_NAME = 'folder.yaml'
export const MAX_FOLDER_MANIFEST_BYTES = 64 * 1024

function unquoteYamlScalar(raw) {
  const value = raw.trim()
  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    try {
      const parsed = JSON.parse(value)
      return typeof parsed === 'string' ? parsed : null
    } catch {
      return null
    }
  }
  if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) {
    return value.slice(1, -1).replace(/''/g, "'")
  }
  return value
}

function stripInlineComment(line) {
  let quote = ''
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]
    if (quote) {
      if (ch === '\\' && quote === '"') {
        i += 1
        continue
      }
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i)
    }
  }
  return line
}

function splitYamlMapping(line) {
  let quote = ''
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]
    if (quote) {
      if (ch === '\\' && quote === '"') {
        i += 1
        continue
      }
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === ':' && (i + 1 === line.length || /\s/.test(line[i + 1]))) {
      return { key: line.slice(0, i).trim(), value: line.slice(i + 1).trim() }
    }
  }
  return null
}

function hasUnsafeSegment(value) {
  return !value || value === '.' || value === '..' || value.toLowerCase() === '.password' || /[\u0000-\u001f\u007f]/.test(value)
}

function validateFileName(value) {
  if (typeof value !== 'string' || value === FOLDER_MANIFEST_NAME || value.includes('\\') || value.startsWith('/')) return false
  return value.split('/').every(segment => !hasUnsafeSegment(segment))
}

function validateFolderPath(value) {
  if (typeof value !== 'string' || !value || value.startsWith('/') || value.endsWith('/') || value.includes('\\')) return false
  return value.split('/').every(segment => !hasUnsafeSegment(segment))
}

function isCanonicalUtcTimestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value
}

export function emptyFolderManifest() {
  return {
    entries: [],
    physicalPrefixes: [],
    folderCreatedAt: new Map(),
    access: new Map(),
    sourceToVirtual: new Map(),
    virtualToSource: new Map(),
  }
}

export function parseFolderManifest(text) {
  const byteLength = new TextEncoder().encode(text).byteLength
  if (byteLength > MAX_FOLDER_MANIFEST_BYTES) throw new Error('Invalid folder.yaml configuration.')

  const allowedSections = new Set(['files', 'physicalPrefixes', 'folderCreatedAt', 'access'])
  const raw = {
    physicalPrefixes: undefined,
    folderCreatedAt: undefined,
    access: undefined,
    files: undefined,
  }
  let currentSection = null
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')
  for (const originalLine of lines) {
    const cleaned = stripInlineComment(originalLine)
    if (!cleaned.trim()) continue
    const indent = cleaned.length - cleaned.trimStart().length
    const trimmed = cleaned.trim()

    if (indent === 0) {
      const pair = splitYamlMapping(trimmed)
      if (!pair) throw new Error('Invalid folder.yaml configuration.')
      const key = unquoteYamlScalar(pair.key)
      if (!key || !allowedSections.has(key)) throw new Error('Invalid folder.yaml configuration.')
      if (pair.value !== '') throw new Error('Invalid folder.yaml configuration.')
      currentSection = key
      if (key === 'physicalPrefixes') raw.physicalPrefixes = []
      else raw[key] = raw[key] ?? {}
      continue
    }

    if (!currentSection) throw new Error('Invalid folder.yaml configuration.')
    if (currentSection === 'physicalPrefixes') {
      if (!trimmed.startsWith('-')) throw new Error('Invalid folder.yaml configuration.')
      const itemRaw = trimmed.slice(1).trim()
      const item = unquoteYamlScalar(itemRaw)
      if (!item || !validateFolderPath(item)) throw new Error('Invalid folder.yaml configuration.')
      raw.physicalPrefixes.push(item)
      continue
    }

    const pair = splitYamlMapping(trimmed)
    if (!pair || !pair.value) throw new Error('Invalid folder.yaml configuration.')
    const key = unquoteYamlScalar(pair.key)
    const value = unquoteYamlScalar(pair.value)
    if (key === null || value === null) throw new Error('Invalid folder.yaml configuration.')
    if (Object.prototype.hasOwnProperty.call(raw[currentSection], key)) {
      throw new Error('Invalid folder.yaml configuration.')
    }
    raw[currentSection][key] = value
  }

  const manifest = emptyFolderManifest()
  if (raw.physicalPrefixes) {
    if (raw.physicalPrefixes.length > 32) throw new Error('Invalid folder.yaml configuration.')
    for (const prefix of raw.physicalPrefixes) {
      if (manifest.physicalPrefixes.includes(prefix)) throw new Error('Invalid folder.yaml configuration.')
      manifest.physicalPrefixes.push(prefix)
    }
  }
  for (const [folderPath, createdAt] of Object.entries(raw.folderCreatedAt ?? {})) {
    if (!validateFolderPath(folderPath) || !isCanonicalUtcTimestamp(createdAt)) {
      throw new Error('Invalid folder.yaml configuration.')
    }
    manifest.folderCreatedAt.set(folderPath, createdAt)
  }
  const seenAccessKeys = new Set()
  for (const [folderPath, level] of Object.entries(raw.access ?? {})) {
    if (!validateFolderPath(folderPath) || (level !== 'public' && level !== 'owner')) {
      throw new Error('Invalid folder.yaml configuration.')
    }
    const normalizedAccessKey = normalizeAccessPath(folderPath)
    if (seenAccessKeys.has(normalizedAccessKey)) throw new Error('Invalid folder.yaml configuration.')
    seenAccessKeys.add(normalizedAccessKey)
    manifest.access.set(folderPath, level)
  }
  for (const [fileName, folderValue] of Object.entries(raw.files ?? {})) {
    if (!validateFileName(fileName) || !validateFolderPath(folderValue)) {
      throw new Error('Invalid folder.yaml configuration.')
    }
    if (fileName.includes('/') && !manifest.physicalPrefixes.some(prefix => fileName.startsWith(`${prefix}/`))) {
      throw new Error('Invalid folder.yaml configuration.')
    }
    const displayName = fileName.split('/').pop()
    const virtualPath = `${folderValue}/${displayName}`
    if (manifest.virtualToSource.has(virtualPath)) throw new Error('Invalid folder.yaml configuration.')
    manifest.entries.push({ fileName, folderPath: folderValue, virtualPath })
    manifest.sourceToVirtual.set(fileName, virtualPath)
    manifest.virtualToSource.set(virtualPath, fileName)
  }

  return manifest
}

export function mappedChildren(manifest, folderPath) {
  const path = String(folderPath || '').replace(/^\/+|\/+$/g, '')
  const prefix = path ? `${path}/` : ''
  const folders = new Set()
  const files = []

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

export function virtualPathForSource(manifest, relativePath) {
  if (relativePath === FOLDER_MANIFEST_NAME) return null
  return manifest.sourceToVirtual.get(relativePath) ?? relativePath
}

export function sourceForVirtualPath(manifest, relativePath) {
  if (relativePath === FOLDER_MANIFEST_NAME) return null
  if (!relativePath.includes('/') && manifest.sourceToVirtual.has(relativePath)) return null
  return manifest.virtualToSource.get(relativePath) ?? relativePath
}

export function isMappedDirectory(manifest, folderPath) {
  const path = String(folderPath || '').replace(/^\/+|\/+$/g, '')
  if (!path) return false
  return manifest.entries.some(entry => entry.folderPath === path || entry.folderPath.startsWith(`${path}/`))
}

function normalizeAccessPath(value) {
  return String(value || '').replace(/^\/+|\/+$/g, '').replace(/\/{2,}/g, '/').toLowerCase()
}

export function getAccessLevelForPath(manifest, path) {
  const normalized = normalizeAccessPath(path)
  if (!normalized || manifest.access.size === 0) return 'public'

  let matchedLength = -1
  let matchedLevel = 'public'
  for (const [rulePath, level] of manifest.access.entries()) {
    const normalizedRule = normalizeAccessPath(rulePath)
    if (!normalizedRule) continue
    if (normalized === normalizedRule || normalized.startsWith(`${normalizedRule}/`)) {
      if (normalizedRule.length > matchedLength) {
        matchedLength = normalizedRule.length
        matchedLevel = level
      }
    }
  }
  return matchedLevel
}

export function getAccessLevelForSourcePath(manifest, sourcePath) {
  if (getAccessLevelForPath(manifest, sourcePath) === 'owner') return 'owner'
  const normalizedSource = String(sourcePath || '').replace(/^\/+|\/+$/g, '')
  const mappedVirtual = manifest.sourceToVirtual.get(normalizedSource)
  if (mappedVirtual && getAccessLevelForPath(manifest, mappedVirtual) === 'owner') return 'owner'
  return 'public'
}

export function isOwnerOnlyPath(manifest, path) {
  const normalized = String(path || '').replace(/^\/+|\/+$/g, '')
  if (getAccessLevelForSourcePath(manifest, normalized) === 'owner') return true
  const mappedSource = manifest.virtualToSource.get(normalized)
  if (mappedSource && getAccessLevelForPath(manifest, mappedSource) === 'owner') return true
  return false
}
