import { execFileSync } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import net from 'node:net'

const dir = mkdtempSync(join(tmpdir(), 'dock-r2-e2e-'))
const getAvailablePort = () =>
  new Promise(resolve => {
    const server = net.createServer()
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close(() => resolve(port))
    })
  })
const mockPort = await getAvailablePort()
const appPort = await getAvailablePort()
const cert = join(dir, 'cert.pem')
const key = join(dir, 'key.pem')
execFileSync(
  'openssl',
  [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-keyout',
    key,
    '-out',
    cert,
    '-days',
    '1',
    '-nodes',
    '-subj',
    '/CN=localhost',
  ],
  { stdio: 'ignore' }
)
const env = {
  ...process.env,
  NODE_TLS_REJECT_UNAUTHORIZED: '0',
  R2_ENDPOINT: `https://127.0.0.1:${mockPort}`,
  R2_ACCESS_KEY_ID: 'local-test',
  R2_SECRET_ACCESS_KEY: 'local-test-secret',
  R2_BUCKET: 'dock-test',
  R2_REGION: 'auto',
  R2_ROOT_PREFIX: 'shared',
  DOCK_SESSION_SECRET: 'e2e-local-test-session-secret-32-bytes',
  OWNER_GITHUB_ID: '102970970',
  OWNER_GITHUB_LOGIN: 'BOOMDEE',
}
const signSession = payload => {
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  const sigB64 = createHmac('sha256', env.DOCK_SESSION_SECRET).update(payloadB64, 'utf8').digest('base64url')
  return `dock_owner_session=${payloadB64}.${sigB64}`
}
const nowSeconds = Math.floor(Date.now() / 1000)
const ownerCookie = signSession({ sub: '102970970', login: 'BOOMDEE', role: 'owner', iat: nowSeconds - 5, exp: nowSeconds + 3600 })
const wrongOwnerCookie = signSession({ sub: '999999', login: 'other-user', role: 'owner', iat: nowSeconds - 5, exp: nowSeconds + 3600 })
const expiredOwnerCookie = signSession({ sub: '102970970', login: 'BOOMDEE', role: 'owner', iat: nowSeconds - 7200, exp: nowSeconds - 60 })
const mock = spawn(process.execPath, ['scripts/mock-r2.mjs', cert, key, String(mockPort)], {
  env,
  stdio: ['ignore', 'pipe', 'inherit'],
})
const app = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', String(appPort)], {
  env,
  stdio: ['ignore', 'pipe', 'inherit'],
})
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const get = async (path, options = {}) => {
  for (let i = 0; i < 30; i++) {
    try {
      const response = await fetch(`http://127.0.0.1:${appPort}${path}`, options)
      return response
    } catch {
      await wait(300)
    }
  }
  throw new Error(`server did not start: ${path}`)
}
const json = async (path, options) => {
  const r = await get(path, options)
  return { r, body: await r.json() }
}
const check = (condition, message) => {
  if (!condition) throw new Error(`FAIL: ${message}`)
  console.log(`PASS: ${message}`)
}
try {
  await wait(1500)
  let x = await json('/api/r2?prefix=')
  check(
    x.r.status === 200 && x.body.items.some(item => item.type === 'folder' && item.name === 'aaa') && x.body.nextCursor === 'page-2',
    'R2 listing returns first page and cursor'
  )
  x = await json('/api/r2?prefix=&cursor=page-2')
  check(x.r.status === 200 && x.body.nextCursor === 'page-3', 'R2 listing follows the second-page cursor')
  x = await json('/api/r2?prefix=&cursor=page-3')
  check(x.r.status === 200 && x.body.nextCursor === 'page-4', 'R2 listing follows the third-page cursor')
  x = await json('/api/r2?prefix=&cursor=page-4')
  check(x.r.status === 200 && x.body.nextCursor === 'page-5', 'R2 listing follows the fourth-page cursor')
  x = await json('/api/r2?prefix=&cursor=page-5')
  check(x.r.status === 200, 'R2 listing continues through the expanded fixture')
  while (x.body.nextCursor) x = await json(`/api/r2?prefix=&cursor=${encodeURIComponent(x.body.nextCursor)}`)
  check(x.r.status === 200 && x.body.nextCursor === null, 'R2 listing terminates after the final page')
  x = await json('/api/?path=%2F%E6%A0%B9%E7%9B%AE%E5%BD%95')
  check(
    x.r.status === 200 && x.body.folder.value.some(i => i.name === '子目录'),
    'original UI folder listing handles Chinese directory'
  )
  x = await json('/api/?path=%2F%E6%A0%B9%E7%9B%AE%E5%BD%95%2F%E6%8A%A5%E5%91%8A.txt')
  check(
    x.r.status === 200 && x.body.file?.name === '报告.txt' && x.body.file.size === 28,
    'API resolves an exact file path with HeadObject'
  )
  x = await json('/api/?path=%2Fzz%E5%86%B2%E7%AA%81')
  check(x.r.status === 200 && x.body.file?.name === 'zz冲突', 'exact file wins when a same-name directory also exists')
  x = await json('/api/?path=%2Fzz%E7%A9%BA%E7%9B%AE%E5%BD%95')
  check(
    x.r.status === 200 && Array.isArray(x.body.folder?.value) && x.body.folder.value.length === 0,
    'directory marker exposes an empty directory'
  )
  x = await json('/api/?path=%2Faaa')
  check(
    x.r.status === 200 && x.body.folder.value.some(item => item.id === 'aaa/xxx.pdf' && item.name === 'xxx.pdf'),
    'folder.yaml maps a root object into a virtual folder'
  )
  x = await json('/api/?path=%2Faaa%2Fxxx.pdf')
  check(x.r.status === 200 && x.body.file?.id === 'aaa/xxx.pdf', 'mapped file detail resolves through its virtual path')
  x = await json('/api/r2?prefix=aaa')
  check(x.r.status === 200 && x.body.items.some(item => item.type === 'file' && item.name === 'xxx.pdf'), 'MCP directory lists mapped files')
  x = await json('/api/search/?q=xxx.pdf')
  check(x.r.status === 200 && x.body.some(item => item.id === 'aaa/xxx.pdf'), 'search returns the mapped virtual path')
  x = await json('/api/item/?id=aaa%2Fxxx.pdf')
  check(x.r.status === 200 && x.body.parentReference.id === 'aaa', 'search item detail keeps the mapped parent folder')
  x = await json('/api/?path=%2Fxxx.pdf')
  check(x.r.status === 404, 'mapped root source is hidden from its original listing path')
  x = await json('/api/?path=%2Ffolder.yaml')
  check(x.r.status === 404, 'folder.yaml is hidden from public directory browsing')
  let r = await get('/api/raw?path=%2Faaa%2Fxxx.pdf')
  check(r.status === 200 && (await r.text()) === 'mapped PDF content', 'mapped file downloads from the original root object')
  r = await get('/api/r2/download?key=aaa%2Fxxx.pdf')
  check(r.status === 200 && (await r.text()) === 'mapped PDF content', 'MCP download accepts a virtual file path')
  const homepage = await json('/api/')
  const createdFolder = homepage.body.folder.value.find(item => item.id === 'aaa')
  const upperFolder = homepage.body.folder.value.find(item => item.id === '八上电子教材')
  const lowerFolder = homepage.body.folder.value.find(item => item.id === '八下电子教材')
  check(
    createdFolder?.createdAt === '2026-01-15T12:00:00.000Z',
    'folder createdAt comes only from the explicit UTC manifest record'
  )
  const upperListing = await json('/api/?path=%2F%E5%85%AB%E4%B8%8A%E7%94%B5%E5%AD%90%E6%95%99%E6%9D%90')
  const lowerListing = await json('/api/?path=%2F%E5%85%AB%E4%B8%8B%E7%94%B5%E5%AD%90%E6%95%99%E6%9D%90')
  const totalSize = listing => listing.body.folder.value.reduce((total, item) => total + (item.file ? item.size : 0), 0)
  const latestModified = listing =>
    listing.body.folder.value.filter(item => item.file).map(item => item.lastModifiedDateTime).sort().at(-1)
  check(
    upperFolder?.size === totalSize(upperListing) &&
      upperFolder?.folder?.childCount === 9 &&
      upperFolder?.lastModifiedDateTime === latestModified(upperListing) &&
      upperFolder.lastModifiedDateTime === '2026-03-01T00:00:00.000Z' &&
      upperFolder.createdAt === null &&
      upperListing.body.folder.value.filter(item => item.file).length === 9,
    'homepage upper textbook folder reports its music and eight textbook files while unknown historical createdAt stays null'
  )
  check(
    lowerFolder?.size === totalSize(lowerListing) &&
      lowerFolder?.folder?.childCount === 7 &&
      lowerFolder?.lastModifiedDateTime === latestModified(lowerListing) &&
      lowerFolder.lastModifiedDateTime === '2026-02-07T00:00:00.000Z' &&
      lowerFolder.createdAt === null,
    'homepage lower textbook folder reports all seven mapped PDFs size, latest time, and child count'
  )
  const upperTextbooks = [
    '信息科技（通用版）.pdf',
    '历史.pdf',
    '地理.pdf',
    '数学.pdf',
    '科学.pdf',
    '英语（人教PEP）.pdf',
    '语文.pdf',
    '道德与法治.pdf',
  ]
  check(
    upperTextbooks.every(name => upperListing.body.folder.value.some(item => item.name === name && item.file)),
    'all eight root-level upper-grade textbook PDFs are virtualized into the upper folder'
  )
  for (const name of upperTextbooks) {
    x = await json(`/api/?path=${encodeURIComponent('/' + name)}`)
    check(x.r.status === 404, `mapped upper textbook ${name} is hidden from the root listing path`)
  }
  const textbooks = [
    ['地理_人教版_八年级下册.pdf', '八下电子教材/地理_人教版_八年级下册.pdf'],
    ['历史_统编版_八年级下册.pdf', '八下电子教材/历史_统编版_八年级下册.pdf'],
    ['数学_浙教版_八年级下册.pdf', '八下电子教材/数学_浙教版_八年级下册.pdf'],
    ['科学_浙教版_八年级下册.pdf', '八下电子教材/科学_浙教版_八年级下册.pdf'],
    ['英语_人教版PEP_八年级下册.pdf', '八下电子教材/英语_人教版PEP_八年级下册.pdf'],
    ['语文_统编版_八年级下册.pdf', '八下电子教材/语文_统编版_八年级下册.pdf'],
    ['道德与法治_统编版_八年级下册.pdf', '八下电子教材/道德与法治_统编版_八年级下册.pdf'],
  ]
  x = await json('/api/?path=%2F%E5%85%AB%E4%B8%8B%E7%94%B5%E5%AD%90%E6%95%99%E6%9D%90')
  check(
    x.r.status === 200 &&
      x.body.folder.value.filter(item => item.file).length === 7 &&
      !x.body.folder.value.some(item => item.id === '八下电子教材/音乐_人教版_八年级下册.pdf'),
    'home textbook folder lists the seven root-prefix PDFs while the legacy music mapping stays virtualized'
  )
  x = await json('/api/?path=%2F%E5%85%AB%E4%B8%8B%2F%E9%9F%B3%E4%B9%90')
  check(
    x.r.status === 200 &&
      x.body.folder.value.some(item => item.id === '八下/音乐/音乐_人教版_八年级下册.pdf') &&
      x.body.folder.value.some(item => item.id === '八下/音乐/旧版' && item.folder),
    'legacy music mappings remain visible in their virtual folder'
  )
  x = await json('/api/?path=%2F%E5%85%AB%E4%B8%8B%2F%E9%9F%B3%E4%B9%90%2F%E6%97%A7%E7%89%88')
  check(x.r.status === 200 && x.body.folder.value.some(item => item.id === '八下/音乐/旧版/旧音乐.pdf'), 'legacy music file detail remains addressable')
  x = await json('/api/?path=%2F%E5%85%AB%E4%B8%8B%2F%E9%9F%B3%E4%B9%90%2F%E9%9F%B3%E4%B9%90_%E4%BA%BA%E6%95%99%E7%89%88_%E5%85%AB%E5%B9%B4%E7%BA%A7%E4%B8%8B%E5%86%8C.pdf')
  check(x.r.status === 200 && x.body.file?.id === '八下/音乐/音乐_人教版_八年级下册.pdf', 'legacy music textbook detail resolves through its virtual path')
  for (const [name, virtualPath] of textbooks) {
    const encoded = encodeURIComponent('/' + virtualPath)
    x = await json(`/api/?path=${encoded}`)
    check(x.r.status === 200 && x.body.file?.id === virtualPath, `API resolves mapped textbook ${name}`)
    r = await get(`/api/raw?path=${encoded}`)
    check(
      r.status === 200 && r.headers.get('content-type')?.startsWith('application/pdf') && (await r.text()).includes('教材 PDF 内容'),
      `raw GET serves mapped textbook ${name}`
    )
  }
  const chineseTextbook = encodeURIComponent('/八下电子教材/语文_统编版_八年级下册.pdf')
  r = await get(`/api/raw?path=${chineseTextbook}`, { headers: { Range: 'bytes=0-5' } })
  check(r.status === 206 && r.headers.get('content-range')?.startsWith('bytes 0-5/'), 'raw serves a mapped external-prefix PDF range')
  r = await get(`/api/raw?path=${chineseTextbook}`, { method: 'HEAD' })
  check(r.status === 200 && r.headers.get('content-length') === String(Buffer.byteLength('语文教材 PDF 内容')), 'HEAD resolves the mapped external-prefix PDF without a body')
  x = await json('/api/search/?q=%E5%85%AB%E5%B9%B4%E7%BA%A7%E4%B8%8B%E5%86%8C')
  check(x.r.status === 200 && x.body.filter(item => item.id.includes('八下电子教材/')).length >= 5, 'search returns mapped external-prefix textbooks')
  x = await json('/api/search/?q=%E6%97%A7%E9%9F%B3%E4%B9%90')
  check(x.r.status === 200 && x.body.some(item => item.id === '八下/音乐/旧版/旧音乐.pdf'), 'search retains the legacy music mapping')
  const unmapped = encodeURIComponent('/八下电子教材/未映射.pdf')
  for (const path of [`/api/?path=${unmapped}`, `/api/raw?path=${unmapped}`]) {
    x = await json(path)
    check(x.r.status === 404, `unmapped whitelisted-prefix object is hidden through ${path.split('?')[0]}`)
  }
  for (const key of ['八下电子教材/未映射.pdf', 'shared/八下电子教材/未映射.pdf']) {
    x = await json(`/api/r2/download?key=${encodeURIComponent(key)}`)
    check(x.r.status === 404, `unmapped object cannot be downloaded with key ${key}`)
  }
  x = await json('/api/?path=%2F%E4%B8%8D%E5%AD%98%E5%9C%A8')
  check(x.r.status === 404, 'missing API path returns 404')
  x = await json('/api/search/?q=%E6%8A%A5%E5%91%8A')
  check(
    x.r.status === 200 &&
      x.body.some(item => item.name === '报告.txt') &&
      x.body.some(item => item.name === '百分%报告.txt'),
    'search finds Chinese and percent filenames'
  )
  x = await json('/api/search/', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ q: '报告', protectedTokens: {} }),
  })
  check(
    x.r.status === 200 && x.body.some(item => item.name === '报告.txt'),
    'POST search accepts protected-token payloads'
  )
  x = await json('/api/item/?id=%E6%A0%B9%E7%9B%AE%E5%BD%95%2F%E6%8A%A5%E5%91%8A.txt')
  check(x.r.status === 200 && x.body.parentReference.id === '根目录', 'item returns parent reference')
  r = await get('/api/raw?path=%2F%E6%A0%B9%E7%9B%AE%E5%BD%95%2F%E6%8A%A5%E5%91%8A.txt')
  check(r.status === 200 && !r.headers.has('content-disposition') && (await r.text()).startsWith('中文报告内容'), 'raw returns inline object for previews')
  r = await get('/api/raw?path=%2F%E6%A0%B9%E7%9B%AE%E5%BD%95%2F%E6%8A%A5%E5%91%8A.txt&download=1')
  check(
    r.status === 200 && r.headers.get('content-disposition') === "attachment; filename*=UTF-8''%E6%8A%A5%E5%91%8A.txt" && (await r.text()).startsWith('中文报告内容'),
    'download returns an attachment with the correct Unicode filename and full content'
  )
  r = await get('/api/raw?path=%2F%E6%A0%B9%E7%9B%AE%E5%BD%95%2F%E6%8A%A5%E5%91%8A.txt', {
    headers: { Range: 'bytes=0-5' },
  })
  check(
    r.status === 206 && r.headers.get('content-range') === 'bytes 0-5/28' && (await r.text()) === '中文',
    'raw returns Range 206 with byte range'
  )
  r = await get('/api/raw?path=%2F%E7%99%BE%E5%88%86%25%E6%8A%A5%E5%91%8A.txt')
  check(
    r.status === 200 && (await r.text()) === 'literal percent filename',
    'raw reads literal percent filename exactly once'
  )
  r = await get('/api/r2/download?key=shared%2Freadme.txt')
  check(
    r.status === 200 && r.headers.get('content-disposition')?.includes('readme.txt'),
    'file download returns attachment'
  )
  x = await json('/api/raw?path=%2Fmissing.txt')
  check(x.r.status === 404, 'missing raw object returns 404')
  x = await json('/api/r2?prefix=../private')
  check(x.r.status === 400, 'invalid prefix is rejected')
  r = await get('/api/', { method: 'POST' })
  check(r.status === 405, 'unsupported method is rejected')
  // Owner-only folder.yaml access control checks
  const schoolFolder = '八上电子教材/学校资料'
  const privatePdf = '八上电子教材/学校资料/八上历史/私有提纲.pdf'
  const publicOverridePdf = '八上电子教材/学校资料/公开示例.pdf'
  check(
    !upperListing.body.folder.value.some(item => item.name === '学校资料') &&
      upperFolder?.folder?.childCount === 9,
    'anonymous parent listing and aggregate metadata hide owner-only folder even with a public override child'
  )
  x = await json(`/api/r2?prefix=${encodeURIComponent('八上电子教材')}`)
  check(
    x.r.status === 200 && !x.body.items.some(item => item.name === '学校资料'),
    'anonymous /api/r2 hides owner-only folder'
  )
  x = await json('/api/search/?q=%E7%A7%81%E6%9C%89%E6%8F%90%E7%BA%B2')
  check(x.r.status === 200 && x.body.length === 0, 'anonymous GET search hides owner-only file')
  x = await json('/api/search/', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ q: '私有提纲', protectedTokens: {} }),
  })
  check(x.r.status === 200 && x.body.length === 0, 'anonymous POST search hides owner-only file')
  for (const endpoint of [
    `/api/?path=${encodeURIComponent('/' + schoolFolder)}`,
    `/api/?path=${encodeURIComponent('/' + privatePdf)}`,
    `/api/r2/?prefix=${encodeURIComponent(schoolFolder)}`,
    `/api/raw/?path=${encodeURIComponent('/' + privatePdf)}`,
    `/api/r2/download/?key=${encodeURIComponent('shared/' + privatePdf)}`,
    `/api/item/?id=${encodeURIComponent(privatePdf)}`,
    `/api/thumbnail/?path=${encodeURIComponent('/' + privatePdf)}`,
  ]) {
    x = await json(endpoint)
    check(
      x.r.status === 401 &&
        x.body?.authRequired === 'github_owner' &&
        (x.r.headers.get('cache-control') || '').includes('private') &&
        (x.r.headers.get('cache-control') || '').includes('no-store'),
      `anonymous request to ${endpoint.split('?')[0]} on owner-only path returns 401 private no-store`
    )
  }
  for (const [label, cookie] of [
    ['wrong owner', wrongOwnerCookie],
    ['expired owner', expiredOwnerCookie],
    ['tampered signature', `${ownerCookie}x`],
  ]) {
    x = await json(`/api/raw?path=${encodeURIComponent('/' + privatePdf)}`, { headers: { Cookie: cookie } })
    check(x.r.status === 401 && x.body?.authRequired === 'github_owner', `${label} cookie is rejected with 401`)
  }
  r = await get(`/api/raw?path=${encodeURIComponent('/' + publicOverridePdf)}`)
  check(
    r.status === 200 && (await r.text()) === 'public override sample PDF',
    'public child override under owner parent remains directly readable anonymously'
  )
  x = await json('/api/?path=%2F%E5%85%AB%E4%B8%8A%E7%94%B5%E5%AD%90%E6%95%99%E6%9D%90', { headers: { Cookie: ownerCookie } })
  check(
    x.r.status === 200 &&
      x.body.folder.value.some(item => item.name === '学校资料') &&
      (x.r.headers.get('cache-control') || '').includes('private'),
    'owner session sees 学校资料 folder with private cache headers'
  )
  x = await json(`/api/?path=${encodeURIComponent('/' + schoolFolder + '/八上历史')}`, { headers: { Cookie: ownerCookie } })
  check(
    x.r.status === 200 && x.body.folder.value.some(item => item.name === '私有提纲.pdf'),
    'owner session lists private history folder'
  )
  x = await json('/api/search/?q=%E7%A7%81%E6%9C%89%E6%8F%90%E7%BA%B2', { headers: { Cookie: ownerCookie } })
  check(
    x.r.status === 200 &&
      x.body.some(item => item.id === privatePdf) &&
      (x.r.headers.get('cache-control') || '').includes('private'),
    'owner session search finds private file with private cache headers'
  )
  r = await get(`/api/raw?path=${encodeURIComponent('/' + privatePdf)}`, { headers: { Cookie: ownerCookie } })
  check(
    r.status === 200 &&
      (await r.text()) === 'private history outline PDF' &&
      (r.headers.get('cache-control') || '').includes('private'),
    'owner session reads private file through /api/raw'
  )
  r = await get(`/api/r2/download?key=${encodeURIComponent('shared/' + privatePdf)}`, { headers: { Cookie: ownerCookie } })
  check(
    r.status === 200 &&
      (await r.text()) === 'private history outline PDF' &&
      (r.headers.get('cache-control') || '').includes('private'),
    'owner session downloads private file through /api/r2/download'
  )
  x = await json(`/api/item/?id=${encodeURIComponent(privatePdf)}`, { headers: { Cookie: ownerCookie } })
  check(x.r.status === 200 && x.body.id === privatePdf, 'owner session reads private item metadata')
  r = await get(`/api/thumbnail/?path=${encodeURIComponent('/' + privatePdf)}`, {
    headers: { Cookie: ownerCookie },
    redirect: 'manual',
  })
  check(
    r.status === 307 && (r.headers.get('cache-control') || '').includes('private'),
    'owner session passes thumbnail gate'
  )
  console.log(
    'E2E R2 checks completed. Client-side file/folder ZIP assembly requires a browser and is not exercised by this API harness.'
  )
} finally {
  app.kill('SIGTERM')
  mock.kill('SIGTERM')
  rmSync(dir, { recursive: true, force: true })
}
