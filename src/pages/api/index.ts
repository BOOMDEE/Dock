import type { NextApiRequest, NextApiResponse } from 'next'
import { listAllObjects, cleanPath, itemForFile } from '../../utils/r2Compat'
import { setPublicReadHeaders } from '../../utils/r2Server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  setPublicReadHeaders(res)
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed.' })
  if (req.query.raw) return res.status(400).json({ error: 'Use /api/raw for file content.' })
  const path = cleanPath(req.query.path ?? '/')
  try {
    const next = typeof req.query.next === 'string' ? req.query.next : undefined
    const { config, prefix, objects, next: nextCursor } = await listAllObjects(path, next)
    const direct = new Map<string, { files: typeof objects }>()
    const files: any[] = []
    for (const object of objects) {
      if (!object.Key || !object.Key.startsWith(config.rootPrefix) || object.Key.endsWith('/')) continue
      const relative = object.Key.slice(prefix.length)
      if (!relative) continue
      const slash = relative.indexOf('/')
      if (slash < 0) files.push(itemForFile(object.Key, config.rootPrefix, object.Size ?? 0, object.LastModified))
      else {
        const name = relative.slice(0, slash)
        if (!direct.has(name)) direct.set(name, { files: [] })
      }
    }
    const folders = Array.from(direct.keys()).sort((a, b) => a.localeCompare(b)).map(name => ({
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
