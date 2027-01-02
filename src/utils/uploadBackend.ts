import { createHmac, randomBytes, timingSafeEqual } from 'crypto'
import type { NextApiRequest, NextApiResponse } from 'next'
import { S3Client } from '@aws-sdk/client-s3'

export const PUBLIC_MAX_BYTES = 10 * 1024 * 1024
export const EVERYONE_MAX_BYTES = 2 * 1024 * 1024 * 1024
export const SHARE_TTL_SECONDS = 24 * 60 * 60
export const PRESIGN_TTL_SECONDS = 15 * 60
export const MIN_PART_BYTES = 5 * 1024 * 1024
export const MAX_PARTS = 10000
export const TOKEN_VERSION = 'u1'
export const PUBLIC_PREFIX = 'public/'
export const TEMP_PREFIX = 'temporary/'

type UploadMode = 'public' | 'everyone'
type UploadOperation = 'part' | 'complete' | 'abort'
export type UploadConfig = {
  client: S3Client
  bucket: string
  endpoint: URL
  region: string
  accessKeyId: string
  secretAccessKey: string
  hmacSecret: string
  allowedOrigins: string[]
}
export type UploadClaims = {
  v: typeof TOKEN_VERSION
  op: UploadOperation
  mode: UploadMode
  key: string
  uploadId: string
  size: number
  partSize: number
  parts: number
  iat: number
  exp: number
}
export type DownloadClaims = {
  v: typeof TOKEN_VERSION
  op: 'download'
  mode: UploadMode
  key: string
  size: number
  completedAt: number
  exp: number
}

let cached: { fingerprint: string; value: UploadConfig } | null = null

export class UploadNotConfiguredError extends Error {
  constructor() {
    super('Anonymous uploads are not configured.')
    this.name = 'UploadNotConfiguredError'
  }
}

export function getUploadConfig(): UploadConfig {
  const accountId = process.env.R2_UPLOAD_ACCOUNT_ID?.trim() ?? ''
  const endpointText = process.env.R2_UPLOAD_ENDPOINT?.trim() || (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '')
  const bucket = process.env.R2_UPLOAD_BUCKET?.trim() ?? ''
  const accessKeyId = process.env.R2_UPLOAD_ACCESS_KEY_ID?.trim() ?? ''
  const secretAccessKey = process.env.R2_UPLOAD_SECRET_ACCESS_KEY?.trim() ?? ''
  const hmacSecret = process.env.UPLOAD_TOKEN_HMAC_SECRET?.trim() ?? ''
  const region = process.env.R2_UPLOAD_REGION?.trim() || 'auto'
  if (!endpointText || !bucket || !accessKeyId || !secretAccessKey || hmacSecret.length < 32) throw new UploadNotConfiguredError()
  let endpoint: URL
  try {
    endpoint = new URL(endpointText)
  } catch {
    throw new UploadNotConfiguredError()
  }
  if (endpoint.protocol !== 'https:' || !/^[a-z0-9][a-z0-9._-]{1,62}$/i.test(bucket)) throw new UploadNotConfiguredError()
  const allowedOrigins = (process.env.UPLOAD_ALLOWED_ORIGINS ?? '').split(',').map(value => value.trim()).filter(Boolean)
  const fingerprint = [endpoint.href, bucket, region, accessKeyId, secretAccessKey, hmacSecret, allowedOrigins.join('|')].join('\0')
  if (!cached || cached.fingerprint !== fingerprint) {
    cached = {
      fingerprint,
      value: {
        client: new S3Client({ region, endpoint: endpoint.href, credentials: { accessKeyId, secretAccessKey } }),
        bucket,
        endpoint,
        region,
        accessKeyId,
        secretAccessKey,
        hmacSecret,
        allowedOrigins,
      },
    }
  }
  return cached.value
}

export function modeLimit(mode: UploadMode): number {
  return mode === 'public' ? PUBLIC_MAX_BYTES : EVERYONE_MAX_BYTES
}

export function validateMode(value: unknown): UploadMode {
  if (value !== 'public' && value !== 'everyone') throw new Error('Invalid upload mode.')
  return value
}

export function validateSize(value: unknown, mode: UploadMode): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0 || value > modeLimit(mode)) {
    throw new Error(`Upload size must be a positive integer no larger than ${modeLimit(mode)} bytes.`)
  }
  return value
}

export function safeFilename(value: unknown): string {
  if (typeof value !== 'string' || value.length < 1 || value.length > 255 || value.includes('\0')) throw new Error('Invalid filename.')
  const base = value.split(/[\\/]/).pop() ?? ''
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, '_').replace(/[^a-zA-Z0-9._ -]/g, '_').trim()
  if (!cleaned || cleaned === '.' || cleaned === '..') throw new Error('Invalid filename.')
  return cleaned.slice(0, 180)
}

export function choosePartSize(size: number): number {
  return Math.max(MIN_PART_BYTES, Math.ceil(size / MAX_PARTS / MIN_PART_BYTES) * MIN_PART_BYTES)
}

export function expectedPartCount(size: number, partSize: number): number {
  return Math.ceil(size / partSize)
}

function b64url(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url')
}
function fromB64(value: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(value) || value.length > 16384) throw new Error('Invalid token.')
  return Buffer.from(value, 'base64url').toString('utf8')
}
function sign(secret: string, value: string): Buffer {
  return createHmac('sha256', secret).update(value).digest()
}
function encodeToken(payload: object, secret: string): string {
  const body = b64url(JSON.stringify(payload))
  return `${body}.${b64url(sign(secret, body))}`
}
function decodeToken<T extends { v: string; exp: number }>(token: unknown, secret: string): T {
  if (typeof token !== 'string' || token.length > 20000) throw new Error('Invalid token.')
  const pieces = token.split('.')
  if (pieces.length !== 2) throw new Error('Invalid token.')
  const expected = sign(secret, pieces[0])
  const actual = Buffer.from(pieces[1], 'base64url')
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new Error('Invalid token.')
  let parsed: T
  try { parsed = JSON.parse(fromB64(pieces[0])) as T } catch { throw new Error('Invalid token.') }
  if (parsed.v !== TOKEN_VERSION || !Number.isSafeInteger(parsed.exp) || Math.floor(Date.now() / 1000) >= parsed.exp) throw new Error('Expired token.')
  return parsed
}

export function createUploadToken(claims: Omit<UploadClaims, 'v'>, secret: string): string {
  return encodeToken({ v: TOKEN_VERSION, ...claims }, secret)
}
export function readUploadToken(token: unknown, secret: string): UploadClaims {
  const claims = decodeToken<UploadClaims>(token, secret)
  if (!['part', 'complete', 'abort'].includes(claims.op) || !['public', 'everyone'].includes(claims.mode) || !claims.key.startsWith(TEMP_PREFIX)) throw new Error('Invalid upload token.')
  if (!Number.isSafeInteger(claims.size) || !Number.isSafeInteger(claims.partSize) || !Number.isSafeInteger(claims.parts) || claims.parts < 1 || claims.parts > MAX_PARTS) throw new Error('Invalid upload token.')
  if (claims.exp > claims.iat + 2 * 60 * 60) throw new Error('Invalid upload token.')
  return claims
}
export function createDownloadToken(input: Omit<DownloadClaims, 'v' | 'op' | 'exp'>, secret: string): string {
  return encodeToken({ v: TOKEN_VERSION, op: 'download', exp: input.completedAt + SHARE_TTL_SECONDS, ...input }, secret)
}
export function readDownloadToken(token: unknown, secret: string): DownloadClaims {
  const claims = decodeToken<DownloadClaims>(token, secret)
  if (claims.op !== 'download' || ![PUBLIC_PREFIX, TEMP_PREFIX].some(prefix => claims.key.startsWith(prefix))) throw new Error('Invalid download token.')
  if (!Number.isSafeInteger(claims.completedAt) || claims.exp !== claims.completedAt + SHARE_TTL_SECONDS) throw new Error('Invalid download token.')
  return claims
}

export function makeKey(mode: UploadMode, filename: string): string {
  const prefix = mode === 'public' ? PUBLIC_PREFIX : TEMP_PREFIX
  return `${prefix}${new Date().toISOString().slice(0, 10)}/${randomBytes(24).toString('hex')}-${filename}`
}

function sha256Hex(value: string | Buffer): string {
  return createHmac('sha256', '').update(value).digest('hex')
}
function hmacSha256(key: Buffer | string, value: string): Buffer {
  return createHmac('sha256', key).update(value).digest()
}
function awsEncode(value: string): string { return encodeURIComponent(value).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`) }
function canonicalPath(path: string): string { return path.split('/').map(segment => awsEncode(decodeURIComponent(segment))).join('/') }

export function presignUploadPart(config: UploadConfig, key: string, uploadId: string, partNumber: number): string {
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > MAX_PARTS) throw new Error('Invalid part number.')
  const now = new Date()
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '').slice(0, 15) + 'Z'
  const date = amzDate.slice(0, 8)
  const credentialScope = `${date}/${config.region}/s3/aws4_request`
  const host = config.endpoint.host
  const query: Record<string, string> = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${config.accessKeyId}/${credentialScope}`,
    'X-Amz-Date': amzDate, 'X-Amz-Expires': String(PRESIGN_TTL_SECONDS), 'X-Amz-SignedHeaders': 'host',
    partNumber: String(partNumber), uploadId,
  }
  const canonicalQuery = Object.keys(query).sort().map(name => `${awsEncode(name)}=${awsEncode(query[name])}`).join('&')
  const canonicalRequest = ['PUT', canonicalPath(`/${config.bucket}/${key}`), canonicalQuery, `host:${host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n')
  const canonicalHash = sha256Hex(canonicalRequest)
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${credentialScope}\n${canonicalHash}`
  const kDate = hmacSha256(`AWS4${config.secretAccessKey}`, date)
  const kRegion = hmacSha256(kDate, config.region)
  const kService = hmacSha256(kRegion, 's3')
  const signingKey = hmacSha256(kService, 'aws4_request')
  query['X-Amz-Signature'] = createHmac('sha256', signingKey).update(stringToSign).digest('hex')
  return `${config.endpoint.origin}/${awsEncode(config.bucket)}/${key.split('/').map(awsEncode).join('/')}?${Object.keys(query).sort().map(name => `${awsEncode(name)}=${awsEncode(query[name])}`).join('&')}`
}

export function assertOrigin(req: NextApiRequest, res: NextApiResponse, config: UploadConfig): boolean {
  const origin = req.headers.origin
  if (origin && (!config.allowedOrigins.length || !config.allowedOrigins.includes(origin))) { res.status(403).json({ error: 'Origin is not allowed.' }); return false }
  if (origin) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type'); res.setHeader('Access-Control-Expose-Headers', 'ETag,Content-Length,Content-Range'); res.setHeader('Access-Control-Max-Age', '600') }
  return true
}

export function rejectMethod(req: NextApiRequest, res: NextApiResponse, methods: string[]): boolean {
  if (req.method === 'OPTIONS') { res.status(204).end(); return true }
  if (!req.method || !methods.includes(req.method)) { res.setHeader('Allow', methods.join(', ')); res.status(405).json({ error: 'Method not allowed.' }); return true }
  return false
}

export function tokenFromRequest(req: NextApiRequest): unknown {
  const value = req.query.token ?? req.body?.token
  return Array.isArray(value) ? value[0] : value
}

export function isSafeUploadClaims(claims: UploadClaims): boolean {
  return claims.key.startsWith(TEMP_PREFIX) && /^[a-z0-9._/-]+$/i.test(claims.key) && claims.uploadId.length > 0 && claims.uploadId.length <= 2048
}
