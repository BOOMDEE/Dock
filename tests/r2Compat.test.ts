import assert from 'node:assert/strict'
import { keyForManifestSource, keyForObjectPath, keyForResolvedPath } from '../src/utils/r2Compat'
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

// GET/HEAD callers share this resolver; Range is passed by getObjectForPath unchanged.
assert.equal(manifest.virtualToSource.has('八下/音乐/音乐.pdf'), true)
console.log('r2 compatibility path tests passed')
