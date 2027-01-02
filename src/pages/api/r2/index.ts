import type { NextApiRequest, NextApiResponse } from 'next'
import { ListObjectsV2Command } from '@aws-sdk/client-s3'
import { getR2ServerConfig, makeScopedPrefix, normalizeRelativePrefix } from '../../../utils/r2Server'
import { headPhysicalObjectForPath, isNotFoundError, loadFolderManifest } from '../../../utils/r2Compat'
import { mappedChildren } from '../../../utils/folderManifest'
import {
  authErrorBody,
  authorizeR2Path,
  getR2RequestToken,
  isVisibleWithinAuthorizedRoute,
  setR2AuthCacheHeaders,
} from '../../../utils/r2Auth'
import { isOwnerAuthenticated } from '../../../utils/ownerSession'

type DirectoryFile = {
  type: 'file'
  key: string
  name: string
  size: number
  lastModified: string | null
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    res.status(405).json({ error: 'Method not allowed.' })
    return
  }

  let config
  try {
    config = getR2ServerConfig()
  } catch {
    return res.status(503).json({ error: 'File browsing is not configured.' })
  }

  let relativePrefix: string
  try {
    relativePrefix = normalizeRelativePrefix(req.query.prefix)
  } catch {
    return res.status(400).json({ error: 'Invalid prefix.' })
  }

  const token = getR2RequestToken(req)
  const isOwner = isOwnerAuthenticated(req)
  const authorization = await authorizeR2Path(relativePrefix, token, { req, isOwner })
  setR2AuthCacheHeaders(res, authorization.protected, token, req)
  if (!authorization.allowed) {
    return res.status(authorization.status ?? 404).json(authErrorBody(authorization))
  }

  const rawCursor = req.query.cursor
  if (rawCursor !== undefined && (typeof rawCursor !== 'string' || rawCursor.length > 8192)) {
    return res.status(400).json({ error: 'Invalid page cursor.' })
  }

  const prefix = makeScopedPrefix(relativePrefix, config.rootPrefix)
  try {
    const [response, manifest] = await Promise.all([
      config.client.send(
        new ListObjectsV2Command({
          Bucket: config.bucket,
          Prefix: prefix,
          Delimiter: '/',
          MaxKeys: 100,
          ...(typeof rawCursor === 'string' && rawCursor ? { ContinuationToken: rawCursor } : {}),
        })
      ),
      loadFolderManifest(config),
    ])
    const folderPath = relativePrefix.replace(/\/+$/, '')
    const virtualChildren = mappedChildren(manifest, folderPath)
    const folders = new Map<string, { type: 'folder'; name: string; prefix: string }>()

    for (const item of response.CommonPrefixes ?? []) {
      const fullPrefix = item.Prefix ?? ''
      if (!fullPrefix.startsWith(config.rootPrefix) || fullPrefix === prefix) continue
      const relativePath = fullPrefix.slice(config.rootPrefix.length)
      const name = relativePath.slice(relativePrefix.length).replace(/\/+$/, '')
      if (name.length > 0 && isVisibleWithinAuthorizedRoute(relativePath, relativePrefix, { manifest, isOwner })) {
        folders.set(name, { type: 'folder', name, prefix: relativePath })
      }
    }
    if (!rawCursor) {
      for (const name of virtualChildren.folders) {
        const logicalPath = folderPath ? `${folderPath}/${name}` : name
        if (isVisibleWithinAuthorizedRoute(logicalPath, relativePrefix, { manifest, isOwner })) {
          folders.set(name, { type: 'folder', name, prefix: logicalPath })
        }
      }
    }

    const files: DirectoryFile[] = (response.Contents ?? [])
      .filter(item => typeof item.Key === 'string' && item.Key !== prefix && item.Key.startsWith(config.rootPrefix))
      .map(item => {
        const key = item.Key as string
        const relativePath = key.slice(config.rootPrefix.length)
        return {
          type: 'file' as const,
          key,
          name: key.slice(prefix.length),
          size: item.Size ?? 0,
          lastModified: item.LastModified?.toISOString() ?? null,
          relativePath,
        }
      })
      .filter(
        item =>
          item.name.length > 0 &&
          item.relativePath !== 'folder.yaml' &&
          !manifest.sourceToVirtual.has(item.relativePath) &&
          isVisibleWithinAuthorizedRoute(item.relativePath, relativePrefix, { manifest, isOwner })
      )
      .map(({ relativePath: _relativePath, ...item }) => item)
    const filesByName = new Map<string, DirectoryFile>()
    for (const file of files) filesByName.set(file.name, file)

    if (!rawCursor) {
      const mappedFiles = await Promise.all(
        virtualChildren.files.map(async entry => {
          if (!isVisibleWithinAuthorizedRoute(entry.virtualPath, relativePrefix, { manifest, isOwner })) return null
          try {
            const { key, object } = await headPhysicalObjectForPath(entry.fileName, config)
            return {
              type: 'file' as const,
              key,
              name: entry.fileName,
              size: object.ContentLength ?? 0,
              lastModified: object.LastModified?.toISOString() ?? null,
            }
          } catch (error) {
            if (isNotFoundError(error)) return null
            throw error
          }
        })
      )
      for (const file of mappedFiles) if (file) filesByName.set(file.name, file)
    }

    return res.status(200).json({
      prefix: folderPath,
      items: [
        ...Array.from(folders.values()).sort((a, b) => a.name.localeCompare(b.name)),
        ...Array.from(filesByName.values()).sort((a, b) => a.name.localeCompare(b.name)),
      ],
      nextCursor: response.IsTruncated ? response.NextContinuationToken ?? null : null,
    })
  } catch (error) {
    console.error('File listing failed:', error instanceof Error ? error.name : 'UnknownError')
    return res.status(502).json({ error: 'Could not load the public file directory.' })
  }
}
