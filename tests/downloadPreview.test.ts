import assert from 'node:assert/strict'
import { buildPathApiUrl } from '../src/utils/pathQuery'

const route = '/阅读/普通报告.pdf'
const previewUrl = buildPathApiUrl('/api/raw', route, { odpt: 'a'.repeat(64) })
const downloadUrl = buildPathApiUrl('/api/raw', route, { odpt: 'a'.repeat(64), download: '1' })

assert.equal(new URL(previewUrl, 'https://dock.test').origin, 'https://dock.test')
assert.equal(new URL(previewUrl, 'https://dock.test').pathname, '/api/raw')
assert.equal(new URL(previewUrl, 'https://dock.test').searchParams.get('download'), null)
assert.equal(new URL(downloadUrl, 'https://dock.test').searchParams.get('download'), '1')
assert.equal(new URL(downloadUrl, 'https://dock.test').searchParams.get('odpt'), 'a'.repeat(64))
console.log('download/preview URL contract passed')
