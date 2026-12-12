import assert from 'node:assert/strict'
import {
  isMappedDirectory,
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

assert.throws(() => parseFolderManifest('files:\n  "../secret.pdf": aaa'))
assert.throws(() => parseFolderManifest('files:\n  "private.pdf": ../private'))
assert.throws(() => parseFolderManifest('files:\n  "private.pdf": .password'))
assert.throws(() => parseFolderManifest('files:\n  "nested/file.pdf": aaa'))
assert.throws(() => parseFolderManifest('files:\n  "folder.yaml": aaa'))
assert.throws(() => parseFolderManifest('files:\n  "file.pdf": [aaa]'))
assert.throws(() => parseFolderManifest('files:\n  "same.pdf": aaa\n  "same.pdf": bbb'))

console.log('folder manifest tests passed')
