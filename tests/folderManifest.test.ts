import assert from 'node:assert/strict'
import {
  getAccessLevelForPath,
  getAccessLevelForSourcePath,
  isMappedDirectory,
  isOwnerOnlyPath,
  mappedChildren,
  parseFolderManifest,
  sourceForVirtualPath,
  virtualPathForSource,
} from '../src/utils/folderManifest'

const manifest = parseFolderManifest(`
files:
  "xxx.pdf": aaa
  "旅行照片.zip": aaa/archive
`)

assert.deepEqual(mappedChildren(manifest, '').folders, ['aaa'])
assert.deepEqual(mappedChildren(manifest, 'aaa').folders, ['archive'])
assert.deepEqual(mappedChildren(manifest, 'aaa').files.map(file => file.virtualPath), ['aaa/xxx.pdf'])
assert.equal(isMappedDirectory(manifest, 'aaa'), true)
assert.equal(isMappedDirectory(manifest, 'aaa/archive'), true)
assert.equal(isMappedDirectory(manifest, 'missing'), false)
assert.equal(sourceForVirtualPath(manifest, 'aaa/xxx.pdf'), 'xxx.pdf')
assert.equal(sourceForVirtualPath(manifest, 'xxx.pdf'), null)
assert.equal(sourceForVirtualPath(manifest, 'folder.yaml'), null)
assert.equal(virtualPathForSource(manifest, 'xxx.pdf'), 'aaa/xxx.pdf')
assert.equal(virtualPathForSource(manifest, 'folder.yaml'), null)
assert.equal(virtualPathForSource(manifest, 'other.pdf'), 'other.pdf')

const crossPrefixManifest = parseFolderManifest(`
physicalPrefixes:
  - 八下电子教材
files:
  "八下电子教材/历史_统编版_八年级下册.pdf": 八下/历史
`)
assert.deepEqual(crossPrefixManifest.physicalPrefixes, ['八下电子教材'])
assert.deepEqual(mappedChildren(crossPrefixManifest, '八下/历史').files.map(file => file.fileName), [
  '八下电子教材/历史_统编版_八年级下册.pdf',
])
assert.equal(
  sourceForVirtualPath(crossPrefixManifest, '八下/历史/历史_统编版_八年级下册.pdf'),
  '八下电子教材/历史_统编版_八年级下册.pdf'
)

const textbookManifest = parseFolderManifest(`
physicalPrefixes:
  - 八下电子教材
files:
  "八下电子教材/语文_统编版_八年级下册.pdf": 八下电子教材
  "八下电子教材/数学_人教版_八年级下册.pdf": 八下电子教材
  "八下电子教材/英语_人教版_八年级下册.pdf": 八下电子教材
  "八下电子教材/物理_人教版_八年级下册.pdf": 八下电子教材
  "八下电子教材/生物_人教版_八年级下册.pdf": 八下电子教材
  "八下电子教材/地理_人教版_八年级下册.pdf": 八下电子教材
  "八下电子教材/历史_统编版_八年级下册.pdf": 八下电子教材
  "八下电子教材/音乐_人教版_八年级下册.pdf": 八下/音乐
`)
assert.equal(mappedChildren(textbookManifest, '八下电子教材').files.length, 7)
assert.equal(
  sourceForVirtualPath(textbookManifest, '八下电子教材/音乐_人教版_八年级下册.pdf'),
  '八下电子教材/音乐_人教版_八年级下册.pdf'
)
assert.equal(
  sourceForVirtualPath(textbookManifest, '八下/音乐/音乐_人教版_八年级下册.pdf'),
  '八下电子教材/音乐_人教版_八年级下册.pdf'
)

assert.throws(() => parseFolderManifest('files:\n  "../secret.pdf": aaa'))
assert.throws(() => parseFolderManifest('files:\n  "private.pdf": ../private'))
assert.throws(() => parseFolderManifest('files:\n  "private.pdf": .password'))
assert.throws(() => parseFolderManifest('files:\n  "nested/file.pdf": aaa'))
assert.throws(() => parseFolderManifest('files:\n  "folder.yaml": aaa'))
assert.throws(() => parseFolderManifest('files:\n  "file.pdf": [aaa]'))
assert.throws(() => parseFolderManifest('files:\n  "same.pdf": aaa\n  "same.pdf": bbb'))
assert.throws(() => parseFolderManifest('files:\n  "八下电子教材/file.pdf": aaa'))
assert.throws(() => parseFolderManifest('physicalPrefixes:\n  - ../private'))

const accessManifest = parseFolderManifest(`
physicalPrefixes:
  - 八下电子教材
access:
  "八上电子教材/学校资料": owner
  "八上电子教材/学校资料/公开示例.pdf": public
  "八下电子教材/private.pdf": owner
files:
  "八下电子教材/private.pdf": 八下/私有映射
`)
assert.equal(getAccessLevelForPath(accessManifest, ''), 'public')
assert.equal(getAccessLevelForPath(accessManifest, '八上电子教材'), 'public')
assert.equal(getAccessLevelForPath(accessManifest, '八上电子教材/学校资料'), 'owner')
assert.equal(getAccessLevelForPath(accessManifest, '八上电子教材/学校资料/八上历史/第一单元.pdf'), 'owner')
assert.equal(getAccessLevelForPath(accessManifest, '八上电子教材/学校资料/公开示例.pdf'), 'public')
assert.equal(getAccessLevelForPath(accessManifest, '八上电子教材/学校资料备份/a.pdf'), 'public')
assert.equal(getAccessLevelForPath(accessManifest, '八上电子教材/学校资料'.toUpperCase()), 'owner')
assert.equal(isOwnerOnlyPath(accessManifest, '八上电子教材/学校资料/a.pdf'), true)
assert.equal(isOwnerOnlyPath(accessManifest, '八下/私有映射/private.pdf'), true)
assert.equal(getAccessLevelForSourcePath(accessManifest, '八下电子教材/private.pdf'), 'owner')

assert.throws(() => parseFolderManifest('access:\n  "../bad": owner'))
assert.throws(() => parseFolderManifest('access:\n  "docs": admin'))
assert.throws(() => parseFolderManifest('access:\n  "docs": [owner]'))
assert.throws(() => parseFolderManifest('access:\n  "docs": owner\n  "Docs": public'))

console.log('folder manifest tests passed')
