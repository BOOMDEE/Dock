import type { NextApiRequest, NextApiResponse } from 'next'
import {
  cleanPath,
  folderMetadataForPath,
  headManifestSource,
  headObjectForPath,
  headPhysicalObjectForPath,
  isNotFoundError,
  itemForFile,
  listAllObjects,
  loadFolderManifest,
} from '../../utils/r2Compat'
import { isMappedDirectory, mappedChildren } from '../../utils/folderManifest'
import {
  authErrorBody,
  authorizeR2Path,
  getR2RequestToken,
  isVisibleWithinAuthorizedRoute,
  setR2AuthCacheHeaders,
} from '../../utils/r2Auth'
import { isOwnerAuthenticated } from '../../utils/ownerSession'
import { isOwnerOnlyPath } from '../../utils/folderManifest'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed.' })
  if (req.query.raw) return res.status(400).json({ error: 'Use /api/raw for file content.' })
  if (req.query.path !== undefined && typeof req.query.path !== 'string')
    return res.status(400).json({ error: 'Path query invalid.' })

  const path = cleanPath(req.query.path ?? '')
  const token = getR2RequestToken(req)
  const isOwner = isOwnerAuthenticated(req)
  const authorization = await authorizeR2Path(path, token, { req, isOwner })
  setR2AuthCacheHeaders(res, authorization.protected, token, req)
  if (!authorization.allowed) {
    return res.status(authorization.status ?? 404).json(authErrorBody(authorization))
  }

  try {
    if (path) {
      try {
        const { config, key, object, displayPath } = await headObjectForPath(path)
        return res.status(200).json({
          file: itemForFile(key, config.rootPrefix, object.ContentLength ?? 0, object.LastModified, displayPath),
        })
      } catch (error) {
        if (!isNotFoundError(error)) {
          console.error('R2 object lookup failed:', error instanceof Error ? error.name : 'UnknownError')
          return res.status(502).json({ error: 'Could not load the public file directory.' })
        }
      }
    }

    const next = typeof req.query.next === 'string' ? req.query.next : undefined
    const { config, prefix, objects, next: nextCursor } = await listAllObjects(path, next)
    const manifest = await loadFolderManifest(config)
    const virtualChildren = mappedChildren(manifest, path)
    const folders = new Set<string>()
    const files = new Map<string, ReturnType<typeof itemForFile>>()

    for (const object of objects) {
      if (!object.Key || !object.Key.startsWith(config.rootPrefix)) continue
      const relativeObjectPath = object.Key.slice(config.rootPrefix.length)
      if (relativeObjectPath === 'folder.yaml' || manifest.sourceToVirtual.has(relativeObjectPath)) continue
      if (!isVisibleWithinAuthorizedRoute(relativeObjectPath, path, { manifest, isOwner })) continue
      const relative = object.Key.slice(prefix.length)
      if (!relative) continue
      const slash = relative.indexOf('/')
      if (slash < 0) {
        const file = itemForFile(object.Key, config.rootPrefix, object.Size ?? 0, object.LastModified, relativeObjectPath)
        files.set(file.id, file)
      } else {
        const folderName = relative.slice(0, slash)
        const childFolderPath = path ? `${path}/${folderName}` : folderName
        if (isOwner || !isOwnerOnlyPath(manifest, childFolderPath)) {
          folders.add(folderName)
        }
      }
    }

    if (!next) {
      for (const name of virtualChildren.folders) {
        const childFolderPath = path ? `${path}/${name}` : name
        if (isVisibleWithinAuthorizedRoute(childFolderPath, path, { manifest, isOwner })) folders.add(name)
      }
    }

    if (!next) {
      const mappedFiles = await Promise.all(
        virtualChildren.files.map(async entry => {
          if (!isVisibleWithinAuthorizedRoute(entry.virtualPath, path, { manifest, isOwner })) return null
          try {
            const { key, config: mappedConfig, object } = await headManifestSource(entry.fileName, manifest, config)
            return itemForFile(
              key,
              mappedConfig.rootPrefix,
              object.ContentLength ?? 0,
              object.LastModified,
              entry.virtualPath
            )
          } catch (error) {
            if (isNotFoundError(error)) return null
            throw error
          }
        })
      )
      for (const file of mappedFiles) if (file) files.set(file.id, file)
    }

    const isVirtualFolder = isMappedDirectory(manifest, path)
    if (path && objects.length === 0 && !isVirtualFolder && files.size === 0 && folders.size === 0) {
      return res.status(404).json({ error: 'Object not found.' })
    }

    const folderNames = Array.from(folders).sort((a, b) => a.localeCompare(b))
    const folderItems: Array<{
      id: string
      name: string
      size: number
      folder: { childCount: number }
      lastModifiedDateTime: string
      createdAt: string | null
    }> = []
    for (let index = 0; index < folderNames.length; index += 8) {
      const batch = await Promise.all(folderNames.slice(index, index + 8).map(async name => {
        const folderPath = path ? `${path}/${name}` : name
        const metadata = await folderMetadataForPath(folderPath, manifest, config, { includeOwnerOnly: isOwner })
        return {
          id: folderPath,
          name,
          size: metadata.size,
          folder: { childCount: metadata.childCount },
          lastModifiedDateTime: metadata.lastModifiedDateTime,
          createdAt: metadata.createdAt,
        }
      }))
      folderItems.push(...batch)
    }

    return res.status(200).json({
      folder: { value: [...folderItems, ...Array.from(files.values()).sort((a, b) => a.name.localeCompare(b.name))] },
      ...(nextCursor ? { next: nextCursor } : {}),
    })
  } catch (error) {
    console.error('R2 listing failed:', error instanceof Error ? error.name : 'UnknownError')
    return res.status(502).json({ error: 'Could not load the public file directory.' })
  }
}
