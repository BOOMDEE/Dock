import { createHash, createHmac, randomUUID, timingSafeEqual } from 'crypto'
import { S3Client } from '@aws-sdk/client-s3'

export const REGULAR_MAX_BYTES = 10 * 1024 * 1024
export const EVERYONEDROP_MAX_BYTES = 2 * 1024 * 1024 * 1024
export const SHARE_TTL_MS = 24 * 60 * 60 * 1000
export const PART_SIZE = 8 * 1024 * 1024
export const MAX_PARTS = Math.ceil(EVERYONEDROP_MAX_BYTES / PART_SIZE)
export const SESSION_TTL_MS = 24 * 60 * 60 * 1000
export const UPLOAD_FILENAME_METADATA_KEY = 'dock-filename-b64'

export type UploadMode = 'regular' | 'everyonedrop'
export type UploadConfig = {
  client: S3Client
  bucket: string
  endpoint: string
  region: string
  accessKeyId: string
  secretAccessKey: string
}
export type UploadSession = {
  key: string
  uploadId: string
  mode: UploadMode
  expectedLength: number
  expiresAt: number
}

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
  try {
    parsed = new URL(endpoint)
  } catch {
    throw new Error('Upload storage is not configured.')
  }
  if (parsed.protocol !== 'https:') throw new Error('Upload storage is not configured.')
  const fingerprint = [endpoint, region, accessKeyId, secretAccessKey, bucket].join('\0')
  if (!cached || cached.fingerprint !== fingerprint)
    cached = {
      fingerprint,
      config: {
        bucket,
        endpoint: parsed.origin,
        region,
        accessKeyId,
        secretAccessKey,
        client: new S3Client({ region, endpoint: parsed.origin, credentials: { accessKeyId, secretAccessKey } }),
      },
    }
  return cached.config
}

export function validateMode(value: unknown): UploadMode | null {
  return value === 'regular' || value === 'everyonedrop' ? value : null
}
export function maxBytesForMode(mode: UploadMode) {
  return mode === 'regular' ? REGULAR_MAX_BYTES : EVERYONEDROP_MAX_BYTES
}
export function safeFilename(value: unknown): string {
  if (typeof value !== 'string') return 'upload'
  const clean = value
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f]/g, '_')
    .replace(/[\\/]/g, '_')
    .trim()
  return Array.from(clean || 'upload').slice(0, 240).join('')
}
export function encodeFilenameMetadata(value: unknown): string {
  let filename = safeFilename(value)
  while (Buffer.byteLength(filename, 'utf8') > 768) filename = Array.from(filename).slice(0, -1).join('')
  return Buffer.from(filename, 'utf8').toString('base64url')
}
export function decodeFilenameMetadata(value: unknown, fallback = 'download'): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 1024 || !/^[A-Za-z0-9_-]+$/.test(value)) return fallback
  try {
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(value, 'base64url'))
    return decoded ? safeFilename(decoded) : fallback
  } catch {
    return fallback
  }
}
export function makeUploadKey(mode: UploadMode): string {
  return `${mode === 'everyonedrop' ? 'everyonedrop' : 'uploads'}/${randomUUID()}`
}
export function isUploadKey(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 200 && /^(uploads|everyonedrop)\/[0-9a-f-]{36}$/i.test(value)
}
export function shareExpiresAtFromLastModified(lastModified: Date | undefined | null): number | null {
  if (!(lastModified instanceof Date) || !Number.isFinite(lastModified.getTime()) || lastModified.getTime() <= 0) return null
  return lastModified.getTime() + SHARE_TTL_MS
}
export function partCountForLength(length: number) {
  return Math.ceil(length / PART_SIZE)
}
export function partLengthForNumber(expectedLength: number, partNumber: number) {
  const count = partCountForLength(expectedLength)
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > count) return null
  return partNumber === count ? expectedLength - PART_SIZE * (count - 1) : PART_SIZE
}

function hmac(key: Buffer | string, value: string) {
  return createHmac('sha256', key).update(value).digest()
}
function hex(value: Buffer) {
  return value.toString('hex')
}
function awsEncode(value: string) {
  return encodeURIComponent(value).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
}
function canonicalPath(path: string) {
  return path.split('/').map(awsEncode).join('/')
}
function sessionSecret() {
  const value = process.env.UPLOAD_SESSION_SECRET?.trim()
  if (!value) throw new Error('Upload sessions are not configured.')
  return value
}
function encode(value: string | Buffer) {
  return Buffer.from(value).toString('base64url')
}

export function createUploadSession(session: Omit<UploadSession, 'expiresAt'>, now = Date.now()) {
  const payload: UploadSession = { ...session, expiresAt: now + SESSION_TTL_MS }
  const body = encode(JSON.stringify(payload))
  return `${body}.${encode(hmac(sessionSecret(), body))}`
}
export function readUploadSession(token: unknown, now = Date.now()): UploadSession | null {
  if (typeof token !== 'string') return null
  const [body, signature, extra] = token.split('.')
  if (!body || !signature || extra) return null
  try {
    const expected = hmac(sessionSecret(), body)
    const actual = Buffer.from(signature, 'base64url')
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null
    const value = JSON.parse(Buffer.from(body, 'base64url').toString()) as UploadSession
    return isUploadKey(value.key) &&
      typeof value.uploadId === 'string' &&
      value.uploadId.length <= 512 &&
      validateMode(value.mode) === value.mode &&
      Number.isSafeInteger(value.expectedLength) &&
      value.expectedLength >= 1 &&
      value.expectedLength <= maxBytesForMode(value.mode) &&
      Number.isSafeInteger(value.expiresAt) &&
      now < value.expiresAt
      ? value
      : null
  } catch {
    return null
  }
}

type PresignOptions = {
  method?: 'GET' | 'PUT'
  expiresSeconds?: number
  expiresAt?: number
  query?: Record<string, string>
  contentLength?: number
  signedAt?: Date
}

/** Create a SigV4 URL whose server-side expiry cannot exceed expiresAt. */
export function presignS3Url(
  config: UploadConfig,
  key: string,
  query: Record<string, string>,
  contentLength: number,
  expiresSeconds = 300
): string {
  return presignS3Request(config, key, { method: 'PUT', query, contentLength, expiresSeconds })
}

export function presignS3GetUrl(
  config: UploadConfig,
  key: string,
  options: { expiresAt?: number; expiresSeconds?: number; query?: Record<string, string> } = {}
): string | null {
  const now = Date.now()
  if (options.expiresAt !== undefined && options.expiresAt - now < 1000) return null
  const maxUntilDeadline = options.expiresAt === undefined
    ? 300
    : Math.floor(options.expiresAt / 1000) - Math.floor(now / 1000)
  const requested = Math.min(options.expiresSeconds ?? 60, maxUntilDeadline, 300)
  if (!Number.isSafeInteger(requested) || requested < 1) return null
  return presignS3Request(config, key, {
    method: 'GET',
    query: options.query ?? {},
    expiresSeconds: requested,
    signedAt: new Date(now),
  })
}

function presignS3Request(
  config: UploadConfig,
  key: string,
  options: PresignOptions & { method: 'GET' | 'PUT' }
): string {
  const now = options.signedAt ?? new Date()
  const amzDate =
    now
      .toISOString()
      .replace(/[-:]|\.\d{3}/g, '')
      .replace('Z', '') + 'Z'
  const date = amzDate.slice(0, 8)
  const endpoint = new URL(config.endpoint)
  const path = `/${config.bucket}/${key}`
  const signedHeaders = options.method === 'PUT' ? 'content-length;host' : 'host'
  const params: Record<string, string> = {
    ...(options.query ?? {}),
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${config.accessKeyId}/${date}/${config.region}/s3/aws4_request`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(Math.max(1, Math.min(300, Math.floor(options.expiresSeconds ?? 60)))),
    'X-Amz-SignedHeaders': signedHeaders,
  }
  const canonicalQuery = Object.keys(params)
    .sort()
    .map(k => `${awsEncode(k)}=${awsEncode(params[k])}`)
    .join('&')
  const canonicalHeaders =
    options.method === 'PUT'
      ? `content-length:${options.contentLength}\nhost:${endpoint.host}\n`
      : `host:${endpoint.host}\n`
  const canonicalRequest = [
    options.method,
    canonicalPath(path),
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    'UNSIGNED-PAYLOAD',
  ].join('\n')
  const scope = `${date}/${config.region}/s3/aws4_request`
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${hex(
    createHash('sha256').update(canonicalRequest).digest()
  )}`
  const kDate = hmac(`AWS4${config.secretAccessKey}`, date)
  const kRegion = hmac(kDate, config.region)
  const kService = hmac(kRegion, 's3')
  const kSigning = hmac(kService, 'aws4_request')
  params['X-Amz-Signature'] = hex(hmac(kSigning, stringToSign))
  return `${endpoint.origin}${path}?${Object.keys(params)
    .sort()
    .map(k => `${awsEncode(k)}=${awsEncode(params[k])}`)
    .join('&')}`
}
