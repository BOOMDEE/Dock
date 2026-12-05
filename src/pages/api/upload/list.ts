import type { NextApiRequest, NextApiResponse } from 'next'
import { HeadObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3'
import { decodeFilenameMetadata, getUploadConfig, UPLOAD_FILENAME_METADATA_KEY } from '../../../utils/uploadServer'

export type PublicUploadItem = {
  key: string
  name: string
  size: number
  lastModified: string | null
  downloadPath: string
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'Method not allowed.' })
  }
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=30')
  let config
  try {
    config = getUploadConfig()
  } catch {
    return res.status(503).json({ error: 'Uploads are not configured.' })
  }
  const cursor = typeof req.query.cursor === 'string' && req.query.cursor.length <= 8192 ? req.query.cursor : undefined
  if (req.query.cursor !== undefined && !cursor) return res.status(400).json({ error: 'Invalid page cursor.' })
  try {
    const response = await config.client.send(
      new ListObjectsV2Command({
        Bucket: config.bucket,
        Prefix: 'uploads/',
        MaxKeys: 50,
        ...(cursor ? { ContinuationToken: cursor } : {}),
      })
    )
    const objects = (response.Contents ?? []).filter(item => {
      const key = item.Key ?? ''
      return key.startsWith('uploads/') && key !== 'uploads/' && !key.endsWith('/')
    })
    const items = await Promise.all(
      objects.map(async object => {
        const key = object.Key as string
        let name = key.slice('uploads/'.length)
        try {
          const head = await config.client.send(new HeadObjectCommand({ Bucket: config.bucket, Key: key }))
          name = decodeFilenameMetadata(head.Metadata?.[UPLOAD_FILENAME_METADATA_KEY], name)
        } catch {
          // Listing remains useful if an object disappears between List and Head.
        }
        return {
          key,
          name,
          size: object.Size ?? 0,
          lastModified: object.LastModified?.toISOString() ?? null,
          downloadPath: `/api/upload/download?key=${encodeURIComponent(key)}`,
        }
      })
    )
    return res.status(200).json({ items, nextCursor: response.IsTruncated ? response.NextContinuationToken ?? null : null })
  } catch (error) {
    console.error('Upload listing failed:', error instanceof Error ? error.name : 'UnknownError')
    return res.status(502).json({ error: 'Could not load public uploads.' })
  }
}
