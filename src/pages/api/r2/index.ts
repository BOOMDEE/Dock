import type { NextApiRequest, NextApiResponse } from 'next'
import { ListObjectsV2Command } from '@aws-sdk/client-s3'
import { getR2ServerConfig, makeScopedPrefix, normalizeRelativePrefix } from '../../../utils/r2Server'
import { authorizeR2Path, getR2RequestToken, isVisibleWithinAuthorizedRoute, setR2AuthCacheHeaders } from '../../../utils/r2Auth'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    res.status(405).json({ error: 'Method not allowed.' })
    return
  }

  let config
  try {
    config = getR2ServerConfig()
  } catch {
    return res.status(503).json({ error: 'File browsing is not configured.' })
  }

  let relativePrefix: string
  try {
    relativePrefix = normalizeRelativePrefix(req.query.prefix)
  } catch {
    return res.status(400).json({ error: 'Invalid prefix.' })
  }

  const token = getR2RequestToken(req)
  const authorization = await authorizeR2Path(relativePrefix, token)
  setR2AuthCacheHeaders(res, authorization.protected, token)
  if (!authorization.allowed) {
    return res.status(authorization.status ?? 404).json({ error: authorization.status === 401 ? 'Password required.' : 'Object not found.' })
  }

  const rawCursor = req.query.cursor
  if (rawCursor !== undefined && (typeof rawCursor !== 'string' || rawCursor.length > 8192)) {
    return res.status(400).json({ error: 'Invalid page cursor.' })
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
      .filter(item => item.name.length > 0 && isVisibleWithinAuthorizedRoute(item.prefix, relativePrefix))
      .sort((a, b) => a.name.localeCompare(b.name))

    const files = (response.Contents ?? [])
      .filter(item => typeof item.Key === 'string' && item.Key !== prefix && item.Key.startsWith(config.rootPrefix))
      .map(item => {
        const key = item.Key as string
        const relativePath = key.slice(config.rootPrefix.length)
        return {
          type: 'file' as const,
          key,
          name: key.slice(prefix.length),
          size: item.Size ?? 0,
          lastModified: item.LastModified?.toISOString() ?? null,
          relativePath,
        }
      })
      .filter(item => item.name.length > 0 && isVisibleWithinAuthorizedRoute(item.relativePath, relativePrefix))
      .map(({ relativePath: _relativePath, ...item }) => item)
      .sort((a, b) => a.name.localeCompare(b.name))

    return res.status(200).json({
      prefix: relativePrefix,
      items: [...folders, ...files],
      nextCursor: response.IsTruncated ? response.NextContinuationToken ?? null : null,
    })
  } catch (error) {
    console.error('File listing failed:', error instanceof Error ? error.name : 'UnknownError')
    return res.status(502).json({ error: 'Could not load the public file directory.' })
  }
}
