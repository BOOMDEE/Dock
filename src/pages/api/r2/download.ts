import type { NextApiRequest, NextApiResponse } from 'next'
import { Readable } from 'stream'
import { pipeline } from 'stream/promises'
import { getR2ServerConfig } from '../../../utils/r2Server'
import { getObjectForPath, isNotFoundError } from '../../../utils/r2Compat'
import { authorizeR2Path, getR2RequestToken, setR2AuthCacheHeaders } from '../../../utils/r2Auth'

export const config = { api: { responseLimit: false } }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'Method not allowed.' })
  }

  let r2Config
  try {
    r2Config = getR2ServerConfig()
  } catch {
    return res.status(503).json({ error: 'File browsing is not configured.' })
  }

  const key = req.query.key
  if (typeof key !== 'string' || key.length === 0 || key.length > 1024 || key.includes('\0')) {
    return res.status(400).json({ error: 'Invalid object key.' })
  }
  const relativePath = r2Config.rootPrefix && key.startsWith(r2Config.rootPrefix) ? key.slice(r2Config.rootPrefix.length) : key
  const segments = relativePath.split('/')
  if (
    !relativePath ||
    relativePath.startsWith('/') ||
    relativePath.endsWith('/') ||
    relativePath.includes('\\') ||
    segments.some(part => !part || part === '.' || part === '..')
  ) {
    return res.status(400).json({ error: 'Invalid object key.' })
  }

  const token = getR2RequestToken(req)
  const authorization = await authorizeR2Path(relativePath, token)
  setR2AuthCacheHeaders(res, authorization.protected, token)
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (!authorization.allowed) {
    return res.status(authorization.status ?? 404).json({ error: authorization.status === 401 ? 'Password required.' : 'Object not found.' })
  }

  try {
    const { object } = await getObjectForPath(relativePath)
    if (!object.Body) return res.status(404).json({ error: 'Object not found.' })

    const filename = (relativePath.split('/').pop() || 'download').replace(/[\u0000-\u001f\u007f]/g, '_')
    const encodedFilename = encodeURIComponent(filename).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
    res.status(200)
    res.setHeader('Content-Type', 'application/octet-stream')
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodedFilename}`)
    if (typeof object.ContentLength === 'number') res.setHeader('Content-Length', String(object.ContentLength))
    await pipeline(object.Body as Readable, res)
  } catch (error) {
    if (isNotFoundError(error)) return res.status(404).json({ error: 'Object not found.' })
    console.error('File download failed:', error instanceof Error ? error.name : 'UnknownError')
    if (!res.headersSent) res.status(502).json({ error: 'Could not download the requested file.' })
    else res.destroy()
  }
}
