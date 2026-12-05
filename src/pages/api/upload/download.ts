import type { NextApiRequest, NextApiResponse } from 'next'
import { HeadObjectCommand } from '@aws-sdk/client-s3'
import {
  decodeFilenameMetadata,
  getUploadConfig,
  isUploadKey,
  presignS3GetUrl,
  shareExpiresAtFromLastModified,
  UPLOAD_FILENAME_METADATA_KEY,
} from '../../../utils/uploadServer'
export const config = { api: { responseLimit: false } }
function contentDisposition(filename: string) {
  const safe =
    filename
      .replace(/[\u0000-\u001f\u007f]/g, '_')
      .replace(/[\\"\r\n]/g, '_')
      .slice(0, 240) || 'download'
  const encoded = encodeURIComponent(safe).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
  return `attachment; filename*=UTF-8''${encoded}`
}
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'Method not allowed.' })
  }
  res.setHeader('Cache-Control', 'no-store, max-age=0')
  const key = req.query.key
  if (!isUploadKey(key)) return res.status(400).json({ error: 'Invalid object key.' })
  let config
  try {
    config = getUploadConfig()
  } catch {
    return res.status(503).json({ error: 'Uploads are not configured.' })
  }
  try {
    const head = await config.client.send(new HeadObjectCommand({ Bucket: config.bucket, Key: key }))
    const isShare = key.startsWith('everyonedrop/')
    const expiresAt = isShare ? shareExpiresAtFromLastModified(head.LastModified) : undefined
    if (isShare && (typeof expiresAt !== 'number' || Date.now() >= expiresAt)) {
      return res.status(410).json({ error: 'This share link has expired.' })
    }
    const url = presignS3GetUrl(config, key, {
      expiresAt: typeof expiresAt === 'number' ? expiresAt : undefined,
      expiresSeconds: 60,
      query: {
        'response-content-type': head.ContentType || 'application/octet-stream',
        'response-content-disposition': contentDisposition(decodeFilenameMetadata(head.Metadata?.[UPLOAD_FILENAME_METADATA_KEY])),
      },
    })
    if (!url) return res.status(410).json({ error: 'This share link is too close to expiry.' })
    res.setHeader('Location', url)
    res.setHeader('Content-Type', 'text/plain; charset=utf-8')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    return res.status(307).end()
  } catch (error) {
    console.error('Upload download signing failed:', error instanceof Error ? error.name : 'UnknownError')
    return res.status(404).json({ error: 'Object not found.' })
  }
}
