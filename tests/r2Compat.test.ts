import assert from 'node:assert/strict'
import { GetObjectCommand } from '@aws-sdk/client-s3'
import { getObjectForPath, keyForManifestSource, keyForObjectPath, keyForResolvedPath, rangeFailureStatus } from '../src/utils/r2Compat'
import { parseFolderManifest } from '../src/utils/folderManifest'

const config = { rootPrefix: '公开目录/', client: {} as never, bucket: '教材' }
const manifest = parseFolderManifest(`
physicalPrefixes:
  - 八下电子教材
files:
  "八下电子教材/物理.pdf": 八下电子教材
  "八下电子教材/音乐.pdf": 八下/音乐
  "旧音乐.pdf": 八下/音乐/旧版
`)

// Explicit virtualToSource mappings may address a bucket-root physical prefix.
assert.equal(
  keyForResolvedPath('八下/音乐/音乐.pdf', '八下电子教材/音乐.pdf', manifest, config),
  '八下电子教材/音乐.pdf'
)
assert.equal(keyForManifestSource('八下电子教材/物理.pdf', manifest, config), '八下电子教材/物理.pdf')

// Unmapped paths, including paths under a declared whitelist prefix, remain rooted.
assert.equal(keyForResolvedPath('八下电子教材/未映射.pdf', '八下电子教材/未映射.pdf', manifest, config), '公开目录/八下电子教材/未映射.pdf')
assert.equal(keyForResolvedPath('旧音乐.pdf', '旧音乐.pdf', manifest, config), '公开目录/旧音乐.pdf')
assert.equal(keyForObjectPath('普通.pdf', config.rootPrefix), '公开目录/普通.pdf')
assert.equal(rangeFailureStatus({ $metadata: { httpStatusCode: 412 } }), 412)
assert.equal(rangeFailureStatus({ $metadata: { httpStatusCode: 416 } }), 416)
assert.equal(rangeFailureStatus({ $metadata: { httpStatusCode: 500 } }), undefined)

// GET/HEAD callers share this resolver; Range and If-Match reach S3-compatible R2 unchanged.
assert.equal(manifest.virtualToSource.has('八下/音乐/音乐.pdf'), true)
const commands: GetObjectCommand[] = []
const rangeConfig = {
  rootPrefix: '公开目录/',
  bucket: '教材',
  client: {
    async send(command: GetObjectCommand) {
      commands.push(command)
      if (command.input.Key === '公开目录/folder.yaml') throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' })
      return { ETag: '"source-etag"' }
    },
  },
} as never
async function verifyRangeAndIfMatch() {
  const result = await getObjectForPath('大文件.pdf', 'bytes=0-1048575', '"source-etag"', rangeConfig)
  const getObjectCommand = commands.at(-1)
  assert.ok(getObjectCommand instanceof GetObjectCommand)
  assert.equal(getObjectCommand?.input.Bucket, '教材')
  assert.equal(getObjectCommand?.input.Key, '公开目录/大文件.pdf')
  assert.equal(getObjectCommand?.input.Range, 'bytes=0-1048575')
  assert.equal(getObjectCommand?.input.IfMatch, '"source-etag"')
  assert.equal(result.object.ETag, '"source-etag"')
  console.log('r2 compatibility Range/If-Match tests passed')
}

verifyRangeAndIfMatch().catch(error => {
  console.error(error)
  process.exitCode = 1
})
