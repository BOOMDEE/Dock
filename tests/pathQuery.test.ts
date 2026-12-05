import assert from 'node:assert/strict'
import { buildPathApiUrl, decodeRoutePath, encodeUrlPathSegments } from '../src/utils/pathQuery'
import { isSearchResultVisible } from '../src/utils/searchVisibility'

const routePath = '/中文目录/报告%23-百分%25-加号%2B-与号%26-问号%3F.pdf'
const expectedPath = '/中文目录/报告#-百分%-加号+-与号&-问号?.pdf'

const readableUrl = new URL(buildPathApiUrl('/api/raw', routePath, { odpt: 'a'.repeat(64) }), 'https://dock.test')
assert.equal(readableUrl.searchParams.get('path'), expectedPath)
assert.equal(readableUrl.searchParams.get('odpt'), 'a'.repeat(64))
assert.ok(readableUrl.searchParams.get('path')?.includes('中文目录'))

const encodedUrl = new URL(buildPathApiUrl('/api/raw', routePath, { odpt: 'a'.repeat(64) }, { encodedPath: true }), 'https://dock.test')
assert.equal(encodedUrl.searchParams.get('path'), expectedPath)
assert.ok(encodedUrl.search.includes('path=%2F'))

const literalPercentRoute = '/目录/literal%2523-name%25.txt'
const literalPercentUrl = new URL(buildPathApiUrl('/api/raw', literalPercentRoute), 'https://dock.test')
assert.equal(literalPercentUrl.searchParams.get('path'), '/目录/literal%23-name%.txt')

const malformedPercentUrl = new URL(buildPathApiUrl('/api/raw', '/literal%name.txt'), 'https://dock.test')
assert.equal(malformedPercentUrl.searchParams.get('path'), '/literal%name.txt')
const rawMarkdownPath = '图像/带空格 #100%+.png'
assert.equal(decodeRoutePath(encodeUrlPathSegments(rawMarkdownPath)), rawMarkdownPath)
const encodedMarkdownPath = encodeUrlPathSegments('图像/已编码%23与字面%2523.png')
assert.equal(encodeUrlPathSegments(encodedMarkdownPath), encodedMarkdownPath)

assert.equal(isSearchResultVisible('public/report.txt', null, []), true)
assert.equal(isSearchResultVisible('private/report.txt', 'Private', []), false)
assert.equal(isSearchResultVisible('private/report.txt', 'Private', ['private']), true)
assert.equal(isSearchResultVisible('private/nested/report.txt', 'Private/Nested', ['Private']), false)
assert.equal(isSearchResultVisible('private/%2Epassword', 'Private', ['Private']), false)

console.log('path query tests passed')
