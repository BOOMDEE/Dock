import type { NextApiRequest, NextApiResponse } from 'next'
import { ListObjectsV2Command } from '@aws-sdk/client-s3'

import {
  getR2ServerConfig,
  hasValidR2Session,
  makeScopedPrefix,
  normalizeRelativePrefix,
} from '../../../utils/r2Server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store, private')
  res.setHeader('Vary', 'Cookie')

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    res.status(405).json({ error: 'Method not allowed.' })
    return
  }

  let config
  try {
    config = getR2ServerConfig()
  } catch {
    res.status(503).json({ error: 'R2 is not configured.' })
    return
  }

  if (!hasValidR2Session(req, config.sessionSecret)) {
    res.status(401).json({ error: 'Password required.' })
    return
  }

  let relativePrefix: string
  try {
    relativePrefix = normalizeRelativePrefix(req.query.prefix)
  } catch {
    res.status(400).json({ error: 'Invalid prefix.' })
    return
  }

  const rawCursor = req.query.cursor
  if (rawCursor !== undefined && (typeof rawCursor !== 'string' || rawCursor.length > 8192)) {
    res.status(400).json({ error: 'Invalid page cursor.' })
    return
  }

  const prefix = makeScopedPrefix(relativePrefix, config.rootPrefix)

  try {
    const response = await config.client.send(
      new ListObjectsV2Command({
        Bucket: config.bucket,
        Prefix: prefix,
        Delimiter: '/',
        MaxKeys: 100,
        ...(typeof rawCursor === 'string' && rawCursor ? { ContinuationToken: rawCursor } : {}),
      })
    )

    const folders = (response.CommonPrefixes ?? [])
      .map(item => item.Prefix ?? '')
      .filter(fullPrefix => fullPrefix.startsWith(config.rootPrefix) && fullPrefix !== prefix)
      .map(fullPrefix => {
        const relativePath = fullPrefix.slice(config.rootPrefix.length)
        const name = relativePath.slice(relativePrefix.length).replace(/\/+$/, '')
        return { type: 'folder' as const, name, prefix: relativePath }
      })
      .filter(item => item.name.length > 0)
      .sort((a, b) => a.name.localeCompare(b.name))

    const files = (response.Contents ?? [])
      .filter(item => typeof item.Key === 'string' && item.Key !== prefix && item.Key.startsWith(config.rootPrefix))
      .map(item => {
        const key = item.Key as string
        return {
          type: 'file' as const,
          key,
          name: key.slice(prefix.length),
          size: item.Size ?? 0,
          lastModified: item.LastModified?.toISOString() ?? null,
        }
      })
      .filter(item => item.name.length > 0)
      .sort((a, b) => a.name.localeCompare(b.name))

    res.status(200).json({
      bucket: config.bucket,
      prefix: relativePrefix,
      items: [...folders, ...files],
      nextCursor: response.IsTruncated ? response.NextContinuationToken ?? null : null,
    })
  } catch (error) {
    console.error('R2 object listing failed:', error instanceof Error ? error.name : 'UnknownError')
    res.status(502).json({ error: 'Could not read the configured R2 bucket.' })
  }
}
