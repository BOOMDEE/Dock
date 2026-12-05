import assert from 'assert'
import { decodeFilenameMetadata, encodeFilenameMetadata, EVERYONEDROP_MAX_BYTES, REGULAR_MAX_BYTES, isUploadKey, maxBytesForMode, safeFilename, SHARE_TTL_MS, shareExpiresAtFromLastModified, validateMode } from '../src/utils/uploadServer'

assert.equal(validateMode('regular'), 'regular')
assert.equal(validateMode('everyonedrop'), 'everyonedrop')
assert.equal(validateMode('admin'), null)
assert.equal(maxBytesForMode('regular'), 10 * 1024 * 1024)
assert.equal(maxBytesForMode('everyonedrop'), 2 * 1024 * 1024 * 1024)
assert.equal(REGULAR_MAX_BYTES, 10 * 1024 * 1024)
assert.equal(EVERYONEDROP_MAX_BYTES, 2 * 1024 * 1024 * 1024)
assert.equal(safeFilename('../a\\b\u0000.txt'), '.._a_b_.txt')
for (const filename of ['中文 文件.txt', 'emoji-😀.png']) {
  const metadata = encodeFilenameMetadata(filename)
  assert.match(metadata, /^[A-Za-z0-9_-]+$/)
  assert.equal(decodeFilenameMetadata(metadata), filename)
}
assert.equal(decodeFilenameMetadata('not valid!'), 'download')
assert.equal(decodeFilenameMetadata('____'), 'download')
assert.equal(decodeFilenameMetadata(encodeFilenameMetadata('a\u0000b')), 'a_b')
assert.ok(encodeFilenameMetadata('😀'.repeat(240)).length <= 1024)
assert.equal(shareExpiresAtFromLastModified(new Date(1000)), 1000 + SHARE_TTL_MS)
assert.equal(shareExpiresAtFromLastModified(undefined), null)
assert.equal(shareExpiresAtFromLastModified(new Date('invalid')), null)
assert.equal(isUploadKey('uploads/123e4567-e89b-12d3-a456-426614174000'), true)
assert.equal(isUploadKey('everyonedrop/123e4567-e89b-12d3-a456-426614174000'), true)
assert.equal(isUploadKey('uploads/../../secret'), false)
assert.equal(isUploadKey('dock-uploads/123e4567-e89b-12d3-a456-426614174000'), false)
