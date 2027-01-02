import type { NextApiRequest, NextApiResponse } from 'next'
import { CreateMultipartUploadCommand } from '@aws-sdk/client-s3'
import {
  assertOrigin, choosePartSize, createUploadToken, expectedPartCount, getUploadConfig, isSafeUploadClaims,
  makeKey, modeLimit, rejectMethod, safeFilename, UploadNotConfiguredError, validateMode, validateSize,
} from '../../../../utils/uploadBackend'

export const config = { api: { bodyParser: { sizeLimit: '32kb' } } }
const buckets = new Map<string, { started: number; count: number }>()
function allowed(ip: string): boolean {
  const now = Date.now()
  const current = buckets.get(ip)
  if (!current || now - current.started > 60_000) { buckets.set(ip, { started: now, count: 1 }); return true }
  if (current.count >= 10) return false
  current.count += 1
  return true
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  let config
  try { config = getUploadConfig() } catch (error) { if (error instanceof UploadNotConfiguredError) { res.status(503).json({ error: error.message }); return }; res.status(503).json({ error: 'Uploads are not configured.' }); return }
  if (!assertOrigin(req, res, config) || rejectMethod(req, res, ['POST'])) return
  if (!allowed(String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? 'unknown').split(',')[0].trim())) { res.status(429).json({ error: 'Too many upload attempts. Try again later.' }); return }
  try {
    const mode = validateMode(req.body?.mode)
    const size = validateSize(req.body?.size, mode)
    const filename = safeFilename(req.body?.filename)
    const partSize = choosePartSize(size)
    const parts = expectedPartCount(size, partSize)
    const created = Math.floor(Date.now() / 1000)
    const key = makeKey(mode, filename)
    const createdObject = await config.client.send(new CreateMultipartUploadCommand({
      Bucket: config.bucket, Key: key, ContentType: typeof req.body?.contentType === 'string' && req.body.contentType.length <= 200 ? req.body.contentType : 'application/octet-stream',
      Metadata: { 'upload-mode': mode, 'declared-size': String(size), 'created-at': String(created) },
    }))
    if (!createdObject.UploadId || parts < 1 || parts > 10000) throw new Error('Could not start upload.')
    const base = { v: 'u1' as const, mode, key, uploadId: createdObject.UploadId, size, partSize, parts, iat: created, exp: created + 2 * 60 * 60 }
    const secret = config.hmacSecret
    const partToken = createUploadToken({ ...base, op: 'part' }, secret)
    const completeToken = createUploadToken({ ...base, op: 'complete' }, secret)
    const abortToken = createUploadToken({ ...base, op: 'abort' }, secret)
    if (!isSafeUploadClaims({ ...base, op: 'part' })) throw new Error('Unsafe upload state.')
    res.setHeader('Cache-Control', 'no-store')
    res.status(201).json({ uploadId: createdObject.UploadId, key, mode, size, partSize, parts, tokens: { part: partToken, complete: completeToken, abort: abortToken }, maxPartBytes: partSize })
  } catch (error) {
    console.error('Upload initiation failed:', error instanceof Error ? error.name : 'UnknownError')
    res.status(400).json({ error: error instanceof Error && /size|filename|mode|Invalid/.test(error.message) ? error.message : 'Could not start upload.' })
  }
}
