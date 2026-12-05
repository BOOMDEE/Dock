import { createHmac, randomUUID } from 'crypto'
import { S3Client } from '@aws-sdk/client-s3'

export const REGULAR_MAX_BYTES = 10 * 1024 * 1024
export const EVERYONEDROP_MAX_BYTES = 2 * 1024 * 1024 * 1024
export const SHARE_TTL_MS = 24 * 60 * 60 * 1000
export const PART_SIZE = 8 * 1024 * 1024
export const MAX_PARTS = Math.ceil(EVERYONEDROP_MAX_BYTES / PART_SIZE)

export type UploadMode = 'regular' | 'everyonedrop'
export type UploadConfig = { client: S3Client; bucket: string; endpoint: string; region: string; accessKeyId: string; secretAccessKey: string }

let cached: { fingerprint: string; config: UploadConfig } | null = null

export function getUploadConfig(): UploadConfig {
  const accountId = process.env.UPLOAD_R2_ACCOUNT_ID?.trim() || process.env.R2_ACCOUNT_ID?.trim() || ''
  const endpointValue = process.env.UPLOAD_R2_ENDPOINT?.trim() || ''
  const accessKeyId = process.env.UPLOAD_R2_ACCESS_KEY_ID?.trim() || ''
  const secretAccessKey = process.env.UPLOAD_R2_SECRET_ACCESS_KEY?.trim() || ''
  const bucket = process.env.UPLOAD_R2_BUCKET?.trim() || 'dock-uploads'
  const region = process.env.UPLOAD_R2_REGION?.trim() || 'auto'
  const endpoint = endpointValue || (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '')
  if (!accessKeyId || !secretAccessKey || !bucket || !endpoint) throw new Error('Upload storage is not configured.')
  let parsed: URL
  try { parsed = new URL(endpoint) } catch { throw new Error('Upload storage is not configured.') }
  if (parsed.protocol !== 'https:') throw new Error('Upload storage is not configured.')
  const fingerprint = [endpoint, region, accessKeyId, secretAccessKey, bucket].join('\0')
  if (!cached || cached.fingerprint !== fingerprint) {
    cached = { fingerprint, config: { bucket, endpoint: parsed.origin, region, accessKeyId, secretAccessKey, client: new S3Client({ region, endpoint: parsed.origin, credentials: { accessKeyId, secretAccessKey } }) } }
  }
  return cached.config
}

export function validateMode(value: unknown): UploadMode | null { return value === 'regular' || value === 'everyonedrop' ? value : null }
export function maxBytesForMode(mode: UploadMode) { return mode === 'regular' ? REGULAR_MAX_BYTES : EVERYONEDROP_MAX_BYTES }
export function safeFilename(value: unknown): string {
  if (typeof value !== 'string') return 'upload'
  const clean = value.normalize('NFKC').replace(/[\u0000-\u001f\u007f]/g, '_').replace(/[\\/]/g, '_').trim()
  return (clean || 'upload').slice(0, 240)
}
export function makeUploadKey(mode: UploadMode): string { return `${mode === 'everyonedrop' ? 'everyonedrop' : 'uploads'}/${randomUUID()}` }
export function isUploadKey(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 200 && /^(uploads|everyonedrop)\/[0-9a-f-]{36}$/i.test(value)
}
export function expiresAtForMode(mode: UploadMode, completedAt = Date.now()): number | undefined { return mode === 'everyonedrop' ? completedAt + SHARE_TTL_MS : undefined }

function hmac(key: Buffer | string, value: string) { return createHmac('sha256', key).update(value).digest() }
function hex(value: Buffer) { return value.toString('hex') }
function awsEncode(value: string) { return encodeURIComponent(value).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`) }
function canonicalPath(path: string) { return path.split('/').map(awsEncode).join('/') }

export function presignS3Url(config: UploadConfig, key: string, query: Record<string, string>, expiresSeconds = 900): string {
  const now = new Date()
  const amzDate = now.toISOString().replace(/[-:]|\.\d{3}/g, '').replace('Z', '') + 'Z'
  const date = amzDate.slice(0, 8)
  const endpoint = new URL(config.endpoint)
  const path = `/${config.bucket}/${key}`
  const params: Record<string, string> = { ...query, 'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${config.accessKeyId}/${date}/${config.region}/s3/aws4_request`, 'X-Amz-Date': amzDate, 'X-Amz-Expires': String(expiresSeconds), 'X-Amz-SignedHeaders': 'host' }
  const canonicalQuery = Object.keys(params).sort().map(k => `${awsEncode(k)}=${awsEncode(params[k])}`).join('&')
  const host = endpoint.host
  const canonicalRequest = ['PUT', canonicalPath(path), canonicalQuery, `host:${host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n')
  const scope = `${date}/${config.region}/s3/aws4_request`
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${hex(createHmac('sha256', '').update(canonicalRequest).digest())}`
  const kDate = hmac(`AWS4${config.secretAccessKey}`, date)
  const kRegion = hmac(kDate, config.region); const kService = hmac(kRegion, 's3'); const kSigning = hmac(kService, 'aws4_request')
  params['X-Amz-Signature'] = hex(hmac(kSigning, stringToSign))
  return `${endpoint.origin}${path}?${Object.keys(params).sort().map(k => `${awsEncode(k)}=${awsEncode(params[k])}`).join('&')}`
}
