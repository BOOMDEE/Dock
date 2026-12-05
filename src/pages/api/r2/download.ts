import type { NextApiRequest, NextApiResponse } from 'next'
import { GetObjectCommand } from '@aws-sdk/client-s3'
import { Readable } from 'stream'
import { pipeline } from 'stream/promises'

import { getR2ServerConfig, isAllowedObjectKey, setPublicReadHeaders } from '../../../utils/r2Server'

export const config = {
  api: {
    responseLimit: false,
  },
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  setPublicReadHeaders(res)

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    res.status(405).json({ error: 'Method not allowed.' })
    return
  }

  let config
  try {
    config = getR2ServerConfig()
  } catch {
    res.status(503).json({ error: 'File browsing is not configured.' })
    return
  }

  const key = req.query.key
  if (!isAllowedObjectKey(key, config.rootPrefix)) {
    res.status(400).json({ error: 'Invalid object key.' })
    return
  }

  try {
    const object = await config.client.send(new GetObjectCommand({ Bucket: config.bucket, Key: key }))
    if (!object.Body) {
      res.status(404).json({ error: 'Object not found.' })
      return
    }

    const filename = (key.split('/').pop() || 'download').replace(/[\u0000-\u001f\u007f]/g, '_')
    const encodedFilename = encodeURIComponent(filename).replace(
      /[!'()*]/g,
      char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
    )
    res.status(200)
    res.setHeader('Content-Type', 'application/octet-stream')
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodedFilename}`)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    if (typeof object.ContentLength === 'number') res.setHeader('Content-Length', String(object.ContentLength))

    await pipeline(object.Body as Readable, res)
  } catch (error) {
    console.error('File download failed:', error instanceof Error ? error.name : 'UnknownError')
    if (!res.headersSent) res.status(502).json({ error: 'Could not download the requested file.' })
    else res.destroy()
  }
}
