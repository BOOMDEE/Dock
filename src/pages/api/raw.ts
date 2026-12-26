import type { NextApiRequest, NextApiResponse } from 'next'
import { Readable } from 'stream'
import { pipeline } from 'stream/promises'
import { getObjectForPath, cleanPath, rangeFailureStatus } from '../../utils/r2Compat'
import { authorizeR2Path, getR2RequestToken, setR2AuthCacheHeaders } from '../../utils/r2Auth'

const contentTypes: Record<string, string> = {
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.pdf': 'application/pdf',
  '.epub': 'application/epub+zip',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.m4a': 'audio/mp4',
}

function contentDisposition(filename: string) {
  const safe = filename.replace(/[\u0000-\u001f\u007f]/g, '_').replace(/[\\"\r\n]/g, '_').slice(0, 240) || 'download'
  const encoded = encodeURIComponent(safe).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
  return `attachment; filename*=UTF-8''${encoded}`
}

export const config = { api: { responseLimit: false } }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(405).json({ error: 'Method not allowed.' })
  if (req.query.path !== undefined && typeof req.query.path !== 'string') return res.status(400).json({ error: 'Path query invalid.' })

  const path = cleanPath(req.query.path ?? '')
  const token = getR2RequestToken(req)
  const authorization = await authorizeR2Path(path, token)
  setR2AuthCacheHeaders(res, authorization.protected, token)
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (!authorization.allowed) {
    return res.status(authorization.status ?? 404).json({ error: authorization.status === 401 ? 'Password required.' : 'Object not found.' })
  }

  try {
    const range = typeof req.headers.range === 'string' ? req.headers.range : undefined
    const ifMatch = typeof req.headers['if-match'] === 'string' ? req.headers['if-match'] : undefined
    const { key, object } = await getObjectForPath(path, range, ifMatch)
    if (!object.Body) return res.status(404).json({ error: 'Object not found.' })
    const ext = '.' + (key.split('.').pop() || '').toLowerCase()
    res.setHeader('Content-Type', object.ContentType || contentTypes[ext] || 'application/octet-stream')
    if (typeof object.ETag === 'string') res.setHeader('ETag', object.ETag)
    if (req.query.download === '1') {
      res.setHeader('Content-Disposition', contentDisposition(key.split('/').pop() || 'download'))
    }
    if (typeof object.ContentLength === 'number') {
      res.setHeader('Content-Length', String(object.ContentLength))
      res.setHeader('Accept-Ranges', 'bytes')
    }
    if (range && object.ContentRange) {
      res.statusCode = 206
      res.setHeader('Content-Range', object.ContentRange)
    }
    if (req.method === 'HEAD') {
      ;(object.Body as Readable).destroy()
      return res.end()
    }
    await pipeline(object.Body as Readable, res)
  } catch (error) {
    console.error('R2 raw read failed:', error instanceof Error ? error.name : 'UnknownError')
    const rangeStatus = rangeFailureStatus(error)
    if (!res.headersSent && rangeStatus) res.status(rangeStatus).end()
    else if (!res.headersSent) res.status(404).json({ error: 'Object not found.' })
    else res.destroy()
  }
}
