import type { NextApiRequest, NextApiResponse } from 'next'
import { Readable } from 'stream'
import { pipeline } from 'stream/promises'
import { getObjectForPath, cleanPath } from '../../utils/r2Compat'
import { setPublicReadHeaders } from '../../utils/r2Server'

const contentTypes: Record<string, string> = { '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.html': 'text/html; charset=utf-8', '.json': 'application/json; charset=utf-8', '.pdf': 'application/pdf', '.epub': 'application/epub+zip', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.webm': 'video/webm', '.m4a': 'audio/mp4' }
export const config = { api: { responseLimit: false } }
function parseRange(value: string | undefined, size: number): { start: number; end: number } | undefined {
  if (!value || !value.startsWith('bytes=') || !Number.isFinite(size) || size <= 0) return undefined
  const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim())
  if (!match || (!match[1] && !match[2])) return undefined
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  let end = match[2] ? Number(match[2]) : size - 1
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start > end || start >= size) return undefined
  end = Math.min(end, size - 1)
  return { start, end }
}
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  setPublicReadHeaders(res)
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed.' })
  try {
    const path = cleanPath(req.query.path ?? '')
    const range = typeof req.headers.range === 'string' ? req.headers.range : undefined
    const { key, object } = await getObjectForPath(path, range)
    if (!object.Body) return res.status(404).json({ error: 'Object not found.' })
    const ext = '.' + (key.split('.').pop() || '').toLowerCase()
    res.setHeader('Content-Type', object.ContentType || contentTypes[ext] || 'application/octet-stream')
    if (typeof object.ContentLength === 'number') {
      res.setHeader('Content-Length', String(object.ContentLength))
      res.setHeader('Accept-Ranges', 'bytes')
      if (range && object.ContentRange) {
        res.statusCode = 206
        res.setHeader('Content-Range', object.ContentRange)
      }
    }
    await pipeline(object.Body as Readable, res)
  } catch (error) { console.error('R2 raw read failed:', error instanceof Error ? error.name : 'UnknownError'); if (!res.headersSent) res.status(404).json({ error: 'Object not found.' }) }
}
