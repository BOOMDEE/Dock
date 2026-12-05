import assert from 'assert'
import { createHash } from 'crypto'
import {
  createUploadSession,
  partCountForLength,
  partLengthForNumber,
  presignS3GetUrl,
  presignS3Url,
  readUploadSession,
} from '../src/utils/uploadServer'

process.env.UPLOAD_SESSION_SECRET = 'test-only-secret'
const now = 1_700_000_000_000
const session = {
  key: 'uploads/123e4567-e89b-12d3-a456-426614174000',
  uploadId: 'upload-id',
  mode: 'regular' as const,
  expectedLength: 10 * 1024 * 1024,
}
const token = createUploadSession(session, now)
assert.deepEqual(readUploadSession(token, now), { ...session, expiresAt: now + 24 * 60 * 60 * 1000 })
assert.equal(readUploadSession(token, now + 24 * 60 * 60 * 1000), null)
assert.equal(readUploadSession(`${token}x`, now), null)
assert.equal(readUploadSession(token.replace(/.$/, token.endsWith('a') ? 'b' : 'a'), now), null)

assert.equal(partCountForLength(1), 1)
assert.equal(partCountForLength(8 * 1024 * 1024), 1)
assert.equal(partCountForLength(8 * 1024 * 1024 + 1), 2)
assert.equal(partLengthForNumber(10 * 1024 * 1024, 1), 8 * 1024 * 1024)
assert.equal(partLengthForNumber(10 * 1024 * 1024, 2), 2 * 1024 * 1024)
assert.equal(partLengthForNumber(10 * 1024 * 1024, 3), null)

const config = {
  endpoint: 'https://account.r2.cloudflarestorage.com',
  bucket: 'dock-uploads',
  region: 'auto',
  accessKeyId: 'AKID',
  secretAccessKey: 'secret',
  client: {} as never,
}
const url = presignS3Url(config, session.key, { partNumber: '1', uploadId: session.uploadId }, 8 * 1024 * 1024)
const parsed = new URL(url)
assert.equal(parsed.searchParams.get('X-Amz-SignedHeaders'), 'content-length;host')
assert.ok(parsed.searchParams.get('X-Amz-Signature')?.match(/^[0-9a-f]{64}$/))
const originalNow = Date.now
Date.now = () => now
try {
  const getUrl = presignS3GetUrl(config, session.key, {
    expiresAt: now + 2500,
    query: { 'response-content-type': 'application/octet-stream' },
  })
  assert.ok(getUrl)
  const getParsed = new URL(getUrl as string)
  assert.equal(getParsed.searchParams.get('X-Amz-SignedHeaders'), 'host')
  assert.equal(getParsed.searchParams.get('X-Amz-Expires'), '2')
  assert.equal(getParsed.searchParams.get('response-content-type'), 'application/octet-stream')
  assert.equal(presignS3GetUrl(config, session.key, { expiresAt: now + 999 }), null)
  const cappedUrl = presignS3GetUrl(config, session.key, { expiresAt: now + 120_000, expiresSeconds: 60 })
  assert.ok(cappedUrl)
  assert.equal(new URL(cappedUrl as string).searchParams.get('X-Amz-Expires'), '60')
  Date.now = () => now + 999
  const deadline = now + 3_100
  const boundedUrl = presignS3GetUrl(config, session.key, { expiresAt: deadline, expiresSeconds: 60 })
  assert.ok(boundedUrl)
  const bounded = new URL(boundedUrl as string)
  assert.equal(bounded.searchParams.get('X-Amz-Expires'), '3')
  assert.equal(bounded.searchParams.get('X-Amz-Date'), '20231114T221320Z')
  assert.ok(now + Number(bounded.searchParams.get('X-Amz-Expires')) * 1000 <= deadline)
} finally {
  Date.now = originalNow
}
const canonicalHash = createHash('sha256').update('canonical request').digest('hex')
assert.equal(canonicalHash.length, 64)
