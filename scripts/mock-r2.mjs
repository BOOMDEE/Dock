import https from 'node:https'
import fs from 'node:fs'
import { URL } from 'node:url'

const [certFile, keyFile, portArg = '9443'] = process.argv.slice(2)
const port = Number(portArg)
const textbookObjects = [
  ['历史_统编版_八年级下册.pdf', '历史教材 PDF 内容'],
  ['地理_人教版_八年级下册.pdf', '地理教材 PDF 内容'],
  ['数学_浙教版_八年级下册.pdf', '数学教材 PDF 内容'],
  ['科学_浙教版_八年级下册.pdf', '科学教材 PDF 内容'],
  ['英语_人教版PEP_八年级下册.pdf', '英语教材 PDF 内容'],
  ['语文_统编版_八年级下册.pdf', '语文教材 PDF 内容'],
  ['道德与法治_统编版_八年级下册.pdf', '道德与法治教材 PDF 内容'],
  ['音乐_人教版_八年级下册.pdf', '音乐教材 PDF 内容'],
  ['未映射.pdf', 'must not be readable'],
].map(([name, content]) => [`八下电子教材/${name}`, Buffer.from(content, 'utf8')])
const objects = new Map([
  ['shared/根目录/报告.txt', Buffer.from('中文报告内容\n第二行', 'utf8')],
  ['shared/根目录/子目录/资料.md', Buffer.from('# 资料\n内容', 'utf8')],
  ['shared/百分%报告.txt', Buffer.from('literal percent filename', 'utf8')],
  ['shared/readme.txt', Buffer.from('readme from local mock', 'utf8')],
  ['shared/八上音乐.pdf', Buffer.from('八上音乐教材 PDF 内容', 'utf8')],
  ['shared/信息科技（通用版）.pdf', Buffer.from('信息科技教材 PDF 内容', 'utf8')],
  ['shared/历史.pdf', Buffer.from('历史教材 PDF 内容', 'utf8')],
  ['shared/地理.pdf', Buffer.from('地理教材 PDF 内容', 'utf8')],
  ['shared/数学.pdf', Buffer.from('数学教材 PDF 内容', 'utf8')],
  ['shared/科学.pdf', Buffer.from('科学教材 PDF 内容', 'utf8')],
  ['shared/英语（人教PEP）.pdf', Buffer.from('英语教材 PDF 内容', 'utf8')],
  ['shared/语文.pdf', Buffer.from('语文教材 PDF 内容', 'utf8')],
  ['shared/道德与法治.pdf', Buffer.from('道德与法治教材 PDF 内容', 'utf8')],
  ['shared/八上电子教材/学校资料/八上历史/私有提纲.pdf', Buffer.from('private history outline PDF', 'utf8')],
  ['shared/八上电子教材/学校资料/公开示例.pdf', Buffer.from('public override sample PDF', 'utf8')],
  [
    'shared/folder.yaml',
    Buffer.from(
      [
        'physicalPrefixes:',
        '  - 八下电子教材',
        'folderCreatedAt:',
        '  aaa: "2026-01-15T12:00:00.000Z"',
        'access:',
        '  "八上电子教材/学校资料": owner',
        '  "八上电子教材/学校资料/公开示例.pdf": public',
        'files:',
        '  "xxx.pdf": aaa',
        '  "八下电子教材/历史_统编版_八年级下册.pdf": 八下电子教材',
        '  "八下电子教材/地理_人教版_八年级下册.pdf": 八下电子教材',
        '  "八下电子教材/数学_浙教版_八年级下册.pdf": 八下电子教材',
        '  "八下电子教材/科学_浙教版_八年级下册.pdf": 八下电子教材',
        '  "八下电子教材/英语_人教版PEP_八年级下册.pdf": 八下电子教材',
        '  "八下电子教材/语文_统编版_八年级下册.pdf": 八下电子教材',
        '  "八下电子教材/道德与法治_统编版_八年级下册.pdf": 八下电子教材',
        '  "八上音乐.pdf": 八上电子教材',
        '  "信息科技（通用版）.pdf": 八上电子教材',
        '  "历史.pdf": 八上电子教材',
        '  "地理.pdf": 八上电子教材',
        '  "数学.pdf": 八上电子教材',
        '  "科学.pdf": 八上电子教材',
        '  "英语（人教PEP）.pdf": 八上电子教材',
        '  "语文.pdf": 八上电子教材',
        '  "道德与法治.pdf": 八上电子教材',
        '  "八下电子教材/音乐_人教版_八年级下册.pdf": 八下/音乐',
        '  "旧音乐.pdf": 八下/音乐/旧版',
        '',
      ].join('\n'),
      'utf8'
    ),
  ],
  ['shared/xxx.pdf', Buffer.from('mapped PDF content', 'utf8')],
  ['shared/旧音乐.pdf', Buffer.from('旧音乐教材 PDF 内容', 'utf8')],
  ['shared/extra.json', Buffer.from('{"ok":true}', 'utf8')],
  ['shared/zz冲突', Buffer.from('file wins over same-name directory', 'utf8')],
  ['shared/zz冲突/子项.txt', Buffer.from('directory child', 'utf8')],
  ['shared/zz空目录/', Buffer.alloc(0)],
])
for (const [key, value] of textbookObjects) objects.set(key, value)
const xml = value =>
  `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>dock-test</Name>${value}</ListBucketResult>`
const esc = value =>
  String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]))
const lastModified = key =>
  key.includes('八上音乐')
    ? '2026-03-01T00:00:00.000Z'
    : key.includes('道德与法治_统编版_八年级下册')
      ? '2026-02-07T00:00:00.000Z'
      : '2026-02-01T00:00:00.000Z'
const server = https.createServer({ cert: fs.readFileSync(certFile), key: fs.readFileSync(keyFile) }, (req, res) => {
  const u = new URL(req.url, `https://${req.headers.host}`)
  const parts = u.pathname.split('/').filter(Boolean).map(decodeURIComponent)
  const bucket = parts.shift()
  if (bucket !== 'dock-test' || !['GET', 'HEAD'].includes(req.method)) return res.writeHead(404).end()
  if (!parts.length) {
    const prefix = u.searchParams.get('prefix') || ''
    const delimiter = u.searchParams.get('delimiter')
    const token = u.searchParams.get('continuation-token')
    const all = [...objects.keys()].filter(k => k.startsWith(prefix)).sort()
    const pageSize = 2
    const tokenPage = token && /^page-\d+$/.test(token) ? Number(token.slice(5)) : 1
    const start = Math.max(0, (tokenPage - 1) * pageSize)
    const page = all.slice(start, start + pageSize)
    const common = new Set()
    const contents = []
    for (const key of page) {
      const rest = key.slice(prefix.length)
      const slash = rest.indexOf('/')
      if (delimiter && slash >= 0) common.add(prefix + rest.slice(0, slash + 1))
      else
        contents.push(
          `<Contents><Key>${esc(key)}</Key><Size>${
            objects.get(key).length
            }</Size><LastModified>${lastModified(key)}</LastModified></Contents>`
        )
    }
    const truncated = start + pageSize < all.length
    const nextToken = `page-${start / pageSize + 2}`
    const body = xml(
      `<IsTruncated>${truncated}</IsTruncated>${
        truncated ? `<NextContinuationToken>${nextToken}</NextContinuationToken>` : ''
      }${[...common].map(p => `<CommonPrefixes><Prefix>${esc(p)}</Prefix></CommonPrefixes>`).join('')}${contents.join(
        ''
      )}`
    )
    res.writeHead(200, { 'content-type': 'application/xml', 'content-length': Buffer.byteLength(body) }).end(body)
    return
  }
  const key = [bucket, ...parts].slice(1).join('/')
  const full = objects.get(key)
  if (!full) return res.writeHead(404).end()
  const contentType = key.endsWith('.txt')
    ? 'text/plain; charset=utf-8'
    : key.endsWith('.pdf')
      ? 'application/pdf'
      : 'application/octet-stream'
  if (req.method === 'HEAD') {
    const headers = {
      'content-type': contentType,
      'content-length': full.length,
      'last-modified': new Date(lastModified(key)).toUTCString(),
    }
    return res.writeHead(200, headers).end()
  }
  const range = req.headers.range
  let body = full
  const headers = {
    'content-type': contentType,
    'accept-ranges': 'bytes',
  }
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range)
    if (!match) return res.writeHead(416).end()
    const start = match[1] ? Number(match[1]) : Math.max(0, full.length - Number(match[2]))
    const end = Math.min(match[2] ? Number(match[2]) : full.length - 1, full.length - 1)
    if (start > end || start >= full.length) return res.writeHead(416).end()
    body = full.subarray(start, end + 1)
    headers['content-range'] = `bytes ${start}-${end}/${full.length}`
    res.writeHead(206, { ...headers, 'content-length': body.length }).end(body)
    return
  }
  res.writeHead(200, { ...headers, 'content-length': body.length }).end(body)
})
server.listen(port, '127.0.0.1', () => console.log(`mock-r2 listening ${port}`))
