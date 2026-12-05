import type { NextApiRequest, NextApiResponse } from 'next'
import { listAllObjects, cleanPath, headObjectForPath, itemForFile } from '../../utils/r2Compat'
import {
  authorizeR2Path,
  getR2RequestToken,
  isVisibleWithinAuthorizedRoute,
  setR2AuthCacheHeaders,
} from '../../utils/r2Auth'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed.' })
  if (req.query.raw) return res.status(400).json({ error: 'Use /api/raw for file content.' })
  if (req.query.path !== undefined && typeof req.query.path !== 'string')
    return res.status(400).json({ error: 'Path query invalid.' })

  const path = cleanPath(req.query.path ?? '/')
  const token = getR2RequestToken(req)
  const authorization = await authorizeR2Path(path, token)
  setR2AuthCacheHeaders(res, authorization.protected, token)
  if (!authorization.allowed) {
    return res
      .status(authorization.status ?? 404)
      .json({ error: authorization.status === 401 ? 'Password required.' : 'Object not found.' })
  }

  try {
    if (path) {
      try {
        const { config, key, object } = await headObjectForPath(path)
        return res.status(200).json({
          file: itemForFile(key, config.rootPrefix, object.ContentLength ?? 0, object.LastModified),
        })
      } catch (error) {
        const name = error instanceof Error ? error.name : ''
        const statusCode = (error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode
        if (statusCode !== 404 && name !== 'NoSuchKey' && name !== 'NotFound' && name !== 'NoSuchObject') {
          console.error('R2 object lookup failed:', name || 'UnknownError')
          return res.status(502).json({ error: 'Could not load the public file directory.' })
        }
      }
    }

    const next = typeof req.query.next === 'string' ? req.query.next : undefined
    const { config, prefix, objects, next: nextCursor } = await listAllObjects(path, next)
    if (path && objects.length === 0) return res.status(404).json({ error: 'Object not found.' })
    const direct = new Map<string, { files: typeof objects }>()
    const files: any[] = []
    for (const object of objects) {
      if (!object.Key || !object.Key.startsWith(config.rootPrefix) || object.Key.endsWith('/')) continue
      const relativeObjectPath = object.Key.slice(config.rootPrefix.length)
      if (!isVisibleWithinAuthorizedRoute(relativeObjectPath, path)) continue
      const relative = object.Key.slice(prefix.length)
      if (!relative) continue
      const slash = relative.indexOf('/')
      if (slash < 0) files.push(itemForFile(object.Key, config.rootPrefix, object.Size ?? 0, object.LastModified))
      else {
        const name = relative.slice(0, slash)
        if (!direct.has(name)) direct.set(name, { files: [] })
      }
    }
    const folders = Array.from(direct.keys())
      .sort((a, b) => a.localeCompare(b))
      .map(name => ({
        id: `${path}/${name}`,
        name,
        folder: { childCount: 0 },
        lastModifiedDateTime: new Date(0).toISOString(),
      }))
    files.sort((a, b) => a.name.localeCompare(b.name))
    res.status(200).json({ folder: { value: [...folders, ...files] }, ...(nextCursor ? { next: nextCursor } : {}) })
  } catch (error) {
    console.error('R2 listing failed:', error instanceof Error ? error.name : 'UnknownError')
    res.status(502).json({ error: 'Could not load the public file directory.' })
  }
}
