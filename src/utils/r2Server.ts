import type { NextApiRequest, NextApiResponse } from 'next'
import { S3Client } from '@aws-sdk/client-s3'

export class R2NotConfiguredError extends Error {
  constructor() {
    super('R2 is not configured.')
    this.name = 'R2NotConfiguredError'
  }
}

export type R2ServerConfig = {
  client: S3Client
  bucket: string
  rootPrefix: string
}

let cachedClient: { fingerprint: string; client: S3Client } | null = null

export function getR2ServerConfig(): R2ServerConfig {
  const accountId = process.env.R2_ACCOUNT_ID?.trim() ?? ''
  const endpointOverride = process.env.R2_ENDPOINT?.trim() ?? ''
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim() ?? ''
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim() ?? ''
  const bucket = process.env.R2_BUCKET?.trim() ?? ''
  const region = process.env.R2_REGION?.trim() || 'auto'
  const rootFolder = (process.env.R2_ROOT_PREFIX ?? '').trim().replace(/^\/+|\/+$/g, '')

  if (!bucket || !accessKeyId || !secretAccessKey) throw new R2NotConfiguredError()

  const endpoint = endpointOverride || (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '')
  if (!endpoint) throw new R2NotConfiguredError()

  let parsedEndpoint: URL
  try {
    parsedEndpoint = new URL(endpoint)
  } catch {
    throw new R2NotConfiguredError()
  }
  if (parsedEndpoint.protocol !== 'https:') throw new R2NotConfiguredError()

  if (rootFolder.split('/').some(part => part === '.' || part === '..' || part.includes('\0'))) {
    throw new R2NotConfiguredError()
  }

  const rootPrefix = rootFolder ? `${rootFolder}/` : ''
  const fingerprint = [endpoint, region, accessKeyId, secretAccessKey].join('\u0000')
  if (!cachedClient || cachedClient.fingerprint !== fingerprint) {
    cachedClient = {
      fingerprint,
      client: new S3Client({
        region,
        endpoint,
        credentials: { accessKeyId, secretAccessKey },
      }),
    }
  }

  return { client: cachedClient.client, bucket, rootPrefix }
}

export function normalizeRelativePrefix(value: unknown): string {
  if (value === undefined || value === null || value === '') return ''
  if (typeof value !== 'string' || value.length > 1024 || value.includes('\0')) {
    throw new Error('Invalid prefix.')
  }

  const relative = value.replace(/^\/+/, '')
  const parts = relative.split('/').filter(Boolean)
  if (parts.some(part => part === '.' || part === '..')) throw new Error('Invalid prefix.')
  return parts.length ? `${parts.join('/')}/` : ''
}

export function makeScopedPrefix(relativePrefix: string, rootPrefix: string): string {
  return `${rootPrefix}${relativePrefix}`
}

export function isAllowedObjectKey(key: unknown, rootPrefix: string): key is string {
  return (
    typeof key === 'string' &&
    key.length > 0 &&
    key.length <= 1024 &&
    !key.includes('\0') &&
    !key.endsWith('/') &&
    (!rootPrefix || key.startsWith(rootPrefix))
  )
}

export function setPublicReadHeaders(res: NextApiResponse) {
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=15, stale-while-revalidate=45')
}
