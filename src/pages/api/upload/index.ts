import type { NextApiRequest, NextApiResponse } from 'next'
import { CompleteMultipartUploadCommand, CopyObjectCommand, CreateMultipartUploadCommand, ListPartsCommand, HeadObjectCommand } from '@aws-sdk/client-s3'
import { getUploadConfig, isUploadKey, makeUploadKey, maxBytesForMode, PART_SIZE, MAX_PARTS, safeFilename, validateMode, expiresAtForMode } from '../../../utils/uploadServer'

export const config = { api: { bodyParser: { sizeLimit: '32kb' } } }

type Part = { PartNumber: number; ETag: string }
function jsonBody(req: NextApiRequest) { return req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : null }
function validPart(value: unknown): value is Part { return !!value && typeof value === 'object' && Number.isInteger((value as Part).PartNumber) && (value as Part).PartNumber >= 1 && (value as Part).PartNumber <= MAX_PARTS && typeof (value as Part).ETag === 'string' && /^(?:"[^"]+"|[0-9a-f]+)$/i.test((value as Part).ETag) }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed.' }) }
  const body = jsonBody(req)
  const action = typeof body?.action === 'string' ? body.action : 'initiate'
  let config
  try { config = getUploadConfig() } catch { return res.status(503).json({ error: 'Uploads are not configured.' }) }
  try {
    if (action === 'initiate') {
      const mode = validateMode(body?.mode)
      if (!mode) return res.status(400).json({ error: 'Invalid upload mode.' })
      const filename = safeFilename(body?.filename)
      const key = makeUploadKey(mode)
      const created = await config.client.send(new CreateMultipartUploadCommand({ Bucket: config.bucket, Key: key, ContentType: typeof body?.contentType === 'string' && body.contentType.length <= 200 ? body.contentType : 'application/octet-stream', Metadata: { 'dock-mode': mode, 'dock-filename': filename } }))
      if (!created.UploadId) return res.status(502).json({ error: 'Could not create upload.' })
      return res.status(201).json({ key, uploadId: created.UploadId, partSize: PART_SIZE, maxBytes: maxBytesForMode(mode), maxParts: MAX_PARTS })
    }
    if (action === 'part-urls') {
      if (!isUploadKey(body?.key) || typeof body?.uploadId !== 'string' || body.uploadId.length > 512 || !Array.isArray(body?.partNumbers)) return res.status(400).json({ error: 'Invalid upload.' })
      const nums = Array.from(new Set(body.partNumbers)).filter(v => Number.isInteger(v) && v >= 1 && v <= MAX_PARTS) as number[]
      if (!nums.length || nums.length > 256 || nums.length !== body.partNumbers.length) return res.status(400).json({ error: 'Invalid part numbers.' })
      const { presignS3Url } = await import('../../../utils/uploadServer')
      return res.status(200).json({ urls: nums.map(PartNumber => ({ PartNumber, url: presignS3Url(config, body.key as string, { 'partNumber': String(PartNumber), 'uploadId': body.uploadId as string }) })) })
    }
    if (action === 'complete') {
      if (!isUploadKey(body?.key) || typeof body?.uploadId !== 'string' || !Array.isArray(body?.parts) || body.parts.length < 1 || body.parts.length > MAX_PARTS || !body.parts.every(validPart)) return res.status(400).json({ error: 'Invalid completion data.' })
      const parts = body.parts as Part[]
      const unique = new Set(parts.map(p => p.PartNumber)); if (unique.size !== parts.length) return res.status(400).json({ error: 'Duplicate parts.' })
      const listed = await config.client.send(new ListPartsCommand({ Bucket: config.bucket, Key: body.key, UploadId: body.uploadId }))
      const actual = new Map<number, { ETag?: string; Size: number }>((listed.Parts ?? []).map(p => [p.PartNumber as number, { ETag: p.ETag, Size: p.Size ?? 0 }]))
      if (actual.size !== parts.length || parts.some(p => !actual.has(p.PartNumber) || actual.get(p.PartNumber)?.ETag !== p.ETag)) return res.status(400).json({ error: 'Parts do not match storage.' })
      const total = parts.reduce((sum, p) => sum + (actual.get(p.PartNumber)?.Size ?? 0), 0)
      const mode = body.key.startsWith('everyonedrop/') ? 'everyonedrop' : 'regular'
      if (total < 1 || total > maxBytesForMode(mode)) return res.status(413).json({ error: 'Upload exceeds its size limit.' })
      await config.client.send(new CompleteMultipartUploadCommand({ Bucket: config.bucket, Key: body.key, UploadId: body.uploadId, MultipartUpload: { Parts: parts.sort((a, b) => a.PartNumber - b.PartNumber) } }))
      let head = await config.client.send(new HeadObjectCommand({ Bucket: config.bucket, Key: body.key }))
      if (head.ContentLength !== total) return res.status(502).json({ error: 'Completed object size could not be verified.' })
      if (mode === 'everyonedrop') {
        const expiresAt = expiresAtForMode(mode, Date.now()) as number
        await config.client.send(new CopyObjectCommand({ Bucket: config.bucket, Key: body.key, CopySource: `${config.bucket}/${body.key}`, MetadataDirective: 'REPLACE', ContentType: head.ContentType || 'application/octet-stream', Metadata: { ...(head.Metadata ?? {}), 'dock-mode': mode, 'dock-expires-at': String(expiresAt) } }))
        head = await config.client.send(new HeadObjectCommand({ Bucket: config.bucket, Key: body.key }))
        if (head.ContentLength !== total || Number(head.Metadata?.['dock-expires-at']) !== expiresAt) return res.status(502).json({ error: 'Share expiry could not be verified.' })
      }
      return res.status(200).json({ key: body.key, size: total, expiresAt: mode === 'everyonedrop' ? Number(head.Metadata?.['dock-expires-at']) : null, downloadPath: `/api/upload/download?key=${encodeURIComponent(body.key as string)}` })
    }
    return res.status(400).json({ error: 'Unknown upload action.' })
  } catch (error) { console.error('Upload operation failed:', error instanceof Error ? error.name : 'UnknownError'); return res.status(502).json({ error: 'Upload operation failed.' }) }
}
