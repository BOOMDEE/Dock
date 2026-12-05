import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'

const dir = mkdtempSync(join(tmpdir(), 'dock-r2-e2e-'))
const cert = join(dir, 'cert.pem')
const key = join(dir, 'key.pem')
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-keyout', key, '-out', cert, '-days', '1', '-nodes', '-subj', '/CN=localhost'], { stdio: 'ignore' })
const env = { ...process.env, NODE_TLS_REJECT_UNAUTHORIZED: '0', R2_ENDPOINT: 'https://127.0.0.1:9444', R2_ACCESS_KEY_ID: 'local-test', R2_SECRET_ACCESS_KEY: 'local-test-secret', R2_BUCKET: 'dock-test', R2_REGION: 'auto', R2_ROOT_PREFIX: 'shared' }
const mock = spawn(process.execPath, ['scripts/mock-r2.mjs', cert, key, '9444'], { env, stdio: ['ignore', 'pipe', 'inherit'] })
const app = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', '3001'], { env, stdio: ['ignore', 'pipe', 'inherit'] })
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const get = async (path, options = {}) => {
  for (let i = 0; i < 30; i++) {
    try {
      const response = await fetch(`http://127.0.0.1:3001${path}`, options)
      return response
    } catch { await wait(300) }
  }
  throw new Error(`server did not start: ${path}`)
}
const json = async (path, options) => { const r = await get(path, options); return { r, body: await r.json() } }
const check = (condition, message) => { if (!condition) throw new Error(`FAIL: ${message}`); console.log(`PASS: ${message}`) }
try {
  await wait(1500)
  let x = await json('/api/r2?prefix=')
  check(x.r.status === 200 && x.body.items.length === 2 && x.body.nextCursor === 'page-2', 'R2 listing returns first page and cursor')
  x = await json('/api/r2?prefix=&cursor=page-2')
  check(x.r.status === 200 && x.body.items.some(i => i.name === '根目录') && x.body.nextCursor === 'page-3', 'R2 listing follows cursor and preserves Chinese folder')
  x = await json('/api/r2?prefix=&cursor=page-3')
  check(x.r.status === 200 && x.body.nextCursor === null, 'R2 listing terminates after the final page')
  x = await json('/api/?path=%2F%E6%A0%B9%E7%9B%AE%E5%BD%95')
  check(x.r.status === 200 && x.body.folder.value.some(i => i.name === '子目录'), 'original UI folder listing handles Chinese directory')
  x = await json('/api/search/?q=%E6%8A%A5%E5%91%8A')
  check(x.r.status === 200 && x.body.some(item => item.name === '报告.txt') && x.body.some(item => item.name === '百分%报告.txt'), 'search finds Chinese and percent filenames')
  x = await json('/api/search/', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ q: '报告', protectedTokens: {} }),
  })
  check(x.r.status === 200 && x.body.some(item => item.name === '报告.txt'), 'POST search accepts protected-token payloads')
  x = await json('/api/item/?id=%E6%A0%B9%E7%9B%AE%E5%BD%95%2F%E6%8A%A5%E5%91%8A.txt')
  check(x.r.status === 200 && x.body.parentReference.id === '根目录', 'item returns parent reference')
  let r = await get('/api/raw?path=%2F%E6%A0%B9%E7%9B%AE%E5%BD%95%2F%E6%8A%A5%E5%91%8A.txt')
  check(r.status === 200 && (await r.text()).startsWith('中文报告内容'), 'raw returns full object')
  r = await get('/api/raw?path=%2F%E6%A0%B9%E7%9B%AE%E5%BD%95%2F%E6%8A%A5%E5%91%8A.txt', { headers: { Range: 'bytes=0-5' } })
  check(r.status === 206 && r.headers.get('content-range') === 'bytes 0-5/28' && (await r.text()) === '中文', 'raw returns Range 206 with byte range')
  r = await get('/api/raw?path=%2F%E7%99%BE%E5%88%86%25%E6%8A%A5%E5%91%8A.txt')
  check(r.status === 200 && (await r.text()) === 'literal percent filename', 'raw reads literal percent filename exactly once')
  r = await get('/api/r2/download?key=shared%2Freadme.txt')
  check(r.status === 200 && r.headers.get('content-disposition')?.includes('readme.txt'), 'file download returns attachment')
  x = await json('/api/raw?path=%2Fmissing.txt')
  check(x.r.status === 404, 'missing raw object returns 404')
  x = await json('/api/r2?prefix=../private')
  check(x.r.status === 400, 'invalid prefix is rejected')
  r = await get('/api/', { method: 'POST' })
  check(r.status === 405, 'unsupported method is rejected')
  console.log('E2E R2 checks completed. Client-side file/folder ZIP assembly requires a browser and is not exercised by this API harness.')
} finally {
  app.kill('SIGTERM'); mock.kill('SIGTERM'); rmSync(dir, { recursive: true, force: true })
}
