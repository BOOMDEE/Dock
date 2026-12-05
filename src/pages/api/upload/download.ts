import type { NextApiRequest, NextApiResponse } from 'next'
import { GetObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3'
import { Readable } from 'stream'
import { pipeline } from 'stream/promises'
import { decodeFilenameMetadata, getUploadConfig, isUploadKey, UPLOAD_FILENAME_METADATA_KEY } from '../../../utils/uploadServer'

export const config = { api: { responseLimit: false } }
function contentDisposition(filename: string) {
  const safe = filename.replace(/[\u0000-\u001f\u007f]/g, '_').replace(/[\\"\r\n]/g, '_') || 'download'
  const encoded = encodeURIComponent(safe).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
  return `attachment; filename*=UTF-8''${encoded}`
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Method not allowed.' }) }
  res.setHeader('Cache-Control', 'no-store, max-age=0')
  const key = req.query.key
  if (!isUploadKey(key)) return res.status(400).json({ error: 'Invalid object key.' })
  let config
  try { config = getUploadConfig() } catch { return res.status(503).json({ error: 'Uploads are not configured.' }) }
  try {
    const head = await config.client.send(new HeadObjectCommand({ Bucket: config.bucket, Key: key }))
    const expiresAt = key.startsWith('everyonedrop/') ? Number(head.Metadata?.['dock-expires-at']) : 0
    if (key.startsWith('everyonedrop/') && (!Number.isSafeInteger(expiresAt) || expiresAt <= 0 || Date.now() >= expiresAt)) return res.status(410).json({ error: 'This share link has expired.' })
    const object = await config.client.send(new GetObjectCommand({ Bucket: config.bucket, Key: key }))
    if (!object.Body) return res.status(404).json({ error: 'Object not found.' })
    res.status(200)
    res.setHeader('Content-Type', head.ContentType || 'application/octet-stream')
    res.setHeader('Content-Disposition', contentDisposition(decodeFilenameMetadata(head.Metadata?.[UPLOAD_FILENAME_METADATA_KEY])))
    res.setHeader('X-Content-Type-Options', 'nosniff')
    if (typeof head.ContentLength === 'number') res.setHeader('Content-Length', String(head.ContentLength))
    await pipeline(object.Body as Readable, res)
  } catch (error) { console.error('Upload download failed:', error instanceof Error ? error.name : 'UnknownError'); if (!res.headersSent) res.status(404).json({ error: 'Object not found.' }); else res.destroy() }
}
