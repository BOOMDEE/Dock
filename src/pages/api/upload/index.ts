import type { NextApiRequest, NextApiResponse } from 'next'
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CopyObjectCommand,
  CreateMultipartUploadCommand,
  HeadObjectCommand,
  ListPartsCommand,
} from '@aws-sdk/client-s3'
import {
  createUploadSession,
  encodeFilenameMetadata,
  getUploadConfig,
  makeUploadKey,
  maxBytesForMode,
  partCountForLength,
  partLengthForNumber,
  PART_SIZE,
  readUploadSession,
  validateMode,
  expiresAtForMode,
  UPLOAD_FILENAME_METADATA_KEY,
} from '../../../utils/uploadServer'

export const config = { api: { bodyParser: { sizeLimit: '32kb' } } }
type Part = { PartNumber: number; ETag: string }
function jsonBody(req: NextApiRequest) {
  return req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : null
}
function validPart(value: unknown): value is Part {
  return (
    !!value &&
    typeof value === 'object' &&
    Number.isInteger((value as Part).PartNumber) &&
    (value as Part).PartNumber >= 1 &&
    typeof (value as Part).ETag === 'string' &&
    /^(?:"[^"]+"|[0-9a-f]+)$/i.test((value as Part).ETag)
  )
}
export async function abortMultipartUpload(config: Awaited<ReturnType<typeof getUploadConfig>>, key: string, uploadId: string): Promise<boolean> {
  try {
    await config.client.send(new AbortMultipartUploadCommand({ Bucket: config.bucket, Key: key, UploadId: uploadId }))
    return true
  } catch (error) {
    console.error('Upload abort failed:', error instanceof Error ? error.name : 'UnknownError')
    return false
  }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed.' })
  }
  const body = jsonBody(req)
  const action = typeof body?.action === 'string' ? body.action : 'initiate'
  let config
  try {
    config = getUploadConfig()
  } catch {
    return res.status(503).json({ error: 'Uploads are not configured.' })
  }
  let activeSession: { key: string; uploadId: string } | null = null
  try {
    if (action === 'initiate') {
      const mode = validateMode(body?.mode)
      const expectedLength = typeof body?.expectedLength === 'number' ? body.expectedLength : NaN
      if (
        !mode ||
        !Number.isSafeInteger(expectedLength) ||
        expectedLength < 1 ||
        expectedLength > maxBytesForMode(mode)
      )
        return res.status(413).json({ error: 'A valid file size within the limit is required.' })
      const key = makeUploadKey(mode)
      const created = await config.client.send(
        new CreateMultipartUploadCommand({
          Bucket: config.bucket,
          Key: key,
          ContentType:
            typeof body?.contentType === 'string' && body.contentType.length <= 200
              ? body.contentType
              : 'application/octet-stream',
          Metadata: { 'dock-mode': mode, [UPLOAD_FILENAME_METADATA_KEY]: encodeFilenameMetadata(body?.filename), 'dock-expected-length': String(expectedLength) },
        })
      )
      if (!created.UploadId) return res.status(502).json({ error: 'Could not create upload.' })
      activeSession = { key, uploadId: created.UploadId }
      const sessionToken = createUploadSession({ key, uploadId: created.UploadId, mode, expectedLength })
      return res
        .status(201)
        .json({
          key,
          uploadId: created.UploadId,
          sessionToken,
          partSize: PART_SIZE,
          expectedLength,
          maxBytes: maxBytesForMode(mode),
          partCount: partCountForLength(expectedLength),
        })
    }
    if (action === 'abort') {
      const session = readUploadSession(body?.sessionToken)
      if (!session) return res.status(400).json({ error: 'Invalid or expired upload session.' })
      if (!(await abortMultipartUpload(config, session.key, session.uploadId)))
        return res.status(502).json({ error: 'Could not abort upload.' })
      return res.status(204).end()
    }
    if (action === 'part-urls') {
      const session = readUploadSession(body?.sessionToken)
      if (
        !session ||
        body?.key !== session.key ||
        body?.uploadId !== session.uploadId ||
        !Array.isArray(body?.partNumbers)
      )
        return res.status(400).json({ error: 'Invalid or expired upload session.' })
      const nums = Array.from(new Set(body.partNumbers)).filter(
        v => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= partCountForLength(session.expectedLength)
      ) as number[]
      // Keep the exposure window small: the browser asks for only the next part (or a tiny batch).
      if (!nums.length || nums.length !== body.partNumbers.length || nums.length > 4)
        return res.status(400).json({ error: 'Invalid part numbers.' })
      const { presignS3Url } = await import('../../../utils/uploadServer')
      return res
        .status(200)
        .json({
          urls: nums.map(PartNumber => ({
            PartNumber,
            contentLength: partLengthForNumber(session.expectedLength, PartNumber),
            url: presignS3Url(
              config,
              session.key,
              { partNumber: String(PartNumber), uploadId: session.uploadId },
              partLengthForNumber(session.expectedLength, PartNumber) as number
            ),
          })),
        })
    }
    if (action === 'complete') {
      const session = readUploadSession(body?.sessionToken)
      if (
        !session ||
        body?.key !== session.key ||
        body?.uploadId !== session.uploadId ||
        !Array.isArray(body?.parts) ||
        body.parts.length !== partCountForLength(session.expectedLength) ||
        !body.parts.every(validPart)
      )
        return res.status(400).json({ error: 'Invalid completion data.' })
      activeSession = session
      const parts = body.parts as Part[]
      const unique = new Set(parts.map(p => p.PartNumber))
      const plannedCount = partCountForLength(session.expectedLength)
      if (unique.size !== plannedCount || Array.from(unique).some(n => n < 1 || n > plannedCount)) {
        if (!(await abortMultipartUpload(config, session.key, session.uploadId))) return res.status(502).json({ error: 'Could not clean up upload.' })
        return res.status(400).json({ error: 'Parts do not match the upload plan.' })
      }
      const listed = await config.client.send(
        new ListPartsCommand({ Bucket: session.key ? config.bucket : '', Key: session.key, UploadId: session.uploadId })
      )
      const actual = new Map<number, { ETag?: string; Size: number }>(
        (listed.Parts ?? []).map(p => [p.PartNumber as number, { ETag: p.ETag, Size: p.Size ?? 0 }])
      )
      const matches =
        parts.every(
          p =>
            actual.has(p.PartNumber) &&
            actual.get(p.PartNumber)?.ETag === p.ETag &&
            actual.get(p.PartNumber)?.Size === partLengthForNumber(session.expectedLength, p.PartNumber)
        ) && actual.size === plannedCount
      if (!matches) {
        if (!(await abortMultipartUpload(config, session.key, session.uploadId))) return res.status(502).json({ error: 'Could not clean up upload.' })
        return res.status(400).json({ error: 'Parts do not match storage or the declared size.' })
      }
      await config.client.send(
        new CompleteMultipartUploadCommand({
          Bucket: config.bucket,
          Key: session.key,
          UploadId: session.uploadId,
          MultipartUpload: { Parts: parts.sort((a, b) => a.PartNumber - b.PartNumber) },
        })
      )
      const completedAt = Date.now()
      let head = await config.client.send(new HeadObjectCommand({ Bucket: config.bucket, Key: session.key }))
      if (head.ContentLength !== session.expectedLength) {
        await abortMultipartUpload(config, session.key, session.uploadId)
        return res.status(502).json({ error: 'Completed object size could not be verified.' })
      }
      if (session.mode === 'everyonedrop') {
        const expiresAt = expiresAtForMode(session.mode, completedAt) as number
        await config.client.send(
          new CopyObjectCommand({
            Bucket: config.bucket,
            Key: session.key,
            CopySource: `${config.bucket}/${session.key}`,
            MetadataDirective: 'REPLACE',
            ContentType: head.ContentType || 'application/octet-stream',
            Metadata: { ...(head.Metadata ?? {}), 'dock-mode': session.mode, 'dock-expires-at': String(expiresAt) },
          })
        )
        head = await config.client.send(new HeadObjectCommand({ Bucket: config.bucket, Key: session.key }))
        if (head.ContentLength !== session.expectedLength || Number(head.Metadata?.['dock-expires-at']) !== expiresAt)
          return res.status(502).json({ error: 'Share expiry could not be verified.' })
      }
      return res
        .status(200)
        .json({
          key: session.key,
          size: session.expectedLength,
          expiresAt: session.mode === 'everyonedrop' ? Number(head.Metadata?.['dock-expires-at']) : null,
          downloadPath: `/api/upload/download?key=${encodeURIComponent(session.key)}`,
        })
    }
    return res.status(400).json({ error: 'Unknown upload action.' })
  } catch (error) {
    if (activeSession) await abortMultipartUpload(config, activeSession.key, activeSession.uploadId)
    console.error('Upload operation failed:', error instanceof Error ? error.name : 'UnknownError')
    return res.status(502).json({ error: 'Upload operation failed.' })
  }
}
