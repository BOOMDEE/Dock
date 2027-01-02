import test from 'node:test'
import assert from 'node:assert/strict'
import { createDockRangeSource, MAX_DOCUMENT_FILE_BYTES, MAX_PDF_RANGE_BYTES, openPdfSession, parseZipDirectory, parseZipEntryTasks, selectOfficeEntries } from '../range-shards.mjs'

const etag = '"dock-test-etag"'

function makePdf(pageTexts, paddingBytes = 0) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pageTexts.map((_, index) => `${4 + index * 2} 0 R`).join(' ')}] /Count ${pageTexts.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  for (let index = 0; index < pageTexts.length; index += 1) {
    const pageId = 4 + index * 2
    const contentId = pageId + 1
    const text = pageTexts[index].replace(/[()\\]/g, '\\$&')
    const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`)
    objects.push(`<< /Length ${new TextEncoder().encode(stream).length} >>\nstream\n${stream}\nendstream`)
  }
  if (paddingBytes) {
    const padding = 'P'.repeat(paddingBytes)
    objects.push(`<< /Length ${paddingBytes} >>\nstream\n${padding}\nendstream`)
  }
  let source = '%PDF-1.4\n'
  const offsets = [0]
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(new TextEncoder().encode(source).length)
    source += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`
  }
  const xrefOffset = new TextEncoder().encode(source).length
  source += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let index = 1; index < offsets.length; index += 1) source += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`
  source += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`
  return new TextEncoder().encode(source)
}

function makeStoredZip(entries) {
  const encoder = new TextEncoder()
  const locals = []
  const centrals = []
  let localOffset = 0
  for (const [name, content] of Object.entries(entries)) {
    const nameBytes = encoder.encode(name)
    const data = encoder.encode(content)
    const local = new Uint8Array(30 + nameBytes.length + data.length)
    const localView = new DataView(local.buffer)
    localView.setUint32(0, 0x04034b50, true)
    localView.setUint16(4, 20, true)
    localView.setUint16(6, 0x800, true)
    localView.setUint16(8, 0, true)
    localView.setUint32(18, data.length, true)
    localView.setUint32(22, data.length, true)
    localView.setUint16(26, nameBytes.length, true)
    local.set(nameBytes, 30)
    local.set(data, 30 + nameBytes.length)
    locals.push(local)

    const central = new Uint8Array(46 + nameBytes.length)
    const centralView = new DataView(central.buffer)
    centralView.setUint32(0, 0x02014b50, true)
    centralView.setUint16(4, 20, true)
    centralView.setUint16(6, 20, true)
    centralView.setUint16(8, 0x800, true)
    centralView.setUint16(10, 0, true)
    centralView.setUint32(20, data.length, true)
    centralView.setUint32(24, data.length, true)
    centralView.setUint16(28, nameBytes.length, true)
    centralView.setUint32(42, localOffset, true)
    central.set(nameBytes, 46)
    centrals.push(central)
    localOffset += local.length
  }
  const centralSize = centrals.reduce((sum, item) => sum + item.length, 0)
  const end = new Uint8Array(22)
  const endView = new DataView(end.buffer)
  endView.setUint32(0, 0x06054b50, true)
  endView.setUint16(8, centrals.length, true)
  endView.setUint16(10, centrals.length, true)
  endView.setUint32(12, centralSize, true)
  endView.setUint32(16, localOffset, true)
  const output = new Uint8Array(localOffset + centralSize + end.length)
  let offset = 0
  for (const part of [...locals, ...centrals, end]) {
    output.set(part, offset)
    offset += part.length
  }
  return output
}

function rangeFetch(bytes, requests = []) {
  return async (_url, init) => {
    const match = init.headers.Range.match(/^bytes=(\d+)-(\d+)$/)
    assert.ok(match)
    assert.equal(init.headers['If-Match'], etag)
    const start = Number(match[1])
    const end = Number(match[2]) + 1
    requests.push({ start, end })
    return new Response(bytes.slice(start, end), {
      status: 206,
      headers: {
        'Content-Range': `bytes ${start}-${end - 1}/${bytes.length}`,
        'Content-Length': String(end - start),
        ETag: etag,
      },
    })
  }
}

function within(promise, timeoutMs = 2000) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('test operation timed out')), timeoutMs)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

test('accepts exactly 500 MiB metadata and rejects larger or weakly-versioned sources', () => {
  assert.doesNotThrow(() => createDockRangeSource({ path: 'large.pdf', size: MAX_DOCUMENT_FILE_BYTES, etag, fetchImpl: async () => new Response() }))
  assert.throws(() => createDockRangeSource({ path: 'large.pdf', size: MAX_DOCUMENT_FILE_BYTES + 1, etag, fetchImpl: async () => new Response() }), /document-parse-failed/)
  assert.throws(() => createDockRangeSource({ path: '../large.pdf', size: 1, etag, fetchImpl: async () => new Response() }), /document-parse-failed/)
  assert.throws(() => createDockRangeSource({ path: 'large.pdf', size: 1, etag: 'W/"weak"', fetchImpl: async () => new Response() }), /document-parse-failed/)
})

test('PDF.js extracts pages through bounded Range requests instead of downloading a large PDF', async () => {
  const bytes = makePdf(['page-one-visible'], 16 * 1024 * 1024)
  const requests = []
  const source = createDockRangeSource({ path: 'reports/large.pdf', size: bytes.length, etag, fetchImpl: rangeFetch(bytes, requests) })
  const session = await openPdfSession(source)
  try {
    assert.equal(session.pageCount, 1)
    const result = await session.extractPages(1, 1, 64 * 1024)
    assert.match(result.content, /page-one-visible/)
    assert.ok(requests.length > 0)
    assert.ok(requests.every(request => request.end - request.start <= 8 * 1024 * 1024))
    assert.ok(requests.reduce((sum, request) => sum + request.end - request.start, 0) < bytes.length / 4)
  } finally {
    await session.close()
  }
})

test('Range source accepts a contiguous read larger than 8 MiB within the explicit PDF cap', async () => {
  const bytes = new Uint8Array(10 * 1024 * 1024).fill(0x41)
  const requests = []
  const source = createDockRangeSource({ path: 'reports/large-range.pdf', size: bytes.length, etag, fetchImpl: rangeFetch(bytes, requests) })
  const result = await source.readRange(0, bytes.length, MAX_PDF_RANGE_BYTES)
  assert.equal(result.byteLength, bytes.length)
  assert.deepEqual(requests, [{ start: 0, end: bytes.length }])
})

test('PDF range-limit rejection does not race RangeReader registration or hang', async () => {
  const bytes = makePdf(['range-limit-regression'], 16 * 1024 * 1024)
  const source = createDockRangeSource({ path: 'reports/range-limit.pdf', size: bytes.length, etag, fetchImpl: rangeFetch(bytes) })
  await assert.rejects(within(openPdfSession(source, { maxRequests: 0 })), /document-range-limit/)
})

test('PDF Range fetch failures cancel the loading task instead of leaving PDF.js pending', async () => {
  const bytes = makePdf(['range-fetch-regression'])
  const source = createDockRangeSource({
    path: 'reports/range-fetch-failure.pdf',
    size: bytes.length,
    etag,
    fetchImpl: async () => { throw new Error('synthetic-range-fetch-failure') },
  })
  await assert.rejects(within(openPdfSession(source)), /synthetic-range-fetch-failure/)
})

test('ZIP central-directory and full XML-entry reads are range-checked and stream extracted', async () => {
  const bytes = makeStoredZip({
    'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>range-sharded-docx</w:t></w:r></w:p></w:body></w:document>',
    'word/styles.xml': '<w:styles/>',
  })
  const requests = []
  const source = createDockRangeSource({ path: 'reports/report.docx', size: bytes.length, etag, fetchImpl: rangeFetch(bytes, requests) })
  const directory = await parseZipDirectory(source)
  const selected = selectOfficeEntries(directory, 'docx')
  const result = await parseZipEntryTasks(source, selected, 4096)
  assert.equal(result.results[0].content, 'Document\nrange-sharded-docx')
  assert.ok(requests.length >= 3)
  assert.ok(requests.every(request => request.start >= 0 && request.end <= bytes.length))
})

test('Range source rejects a mismatched Content-Range or ETag before using bytes', async () => {
  const bytes = new TextEncoder().encode('0123456789')
  for (const headers of [
    { 'Content-Range': 'bytes 1-4/10', 'Content-Length': '4', ETag: etag },
    { 'Content-Range': 'bytes 1-4/10', 'Content-Length': '4', ETag: '"different"' },
  ]) {
    const source = createDockRangeSource({ path: 'file.pdf', size: bytes.length, etag, fetchImpl: async () => new Response(bytes.slice(0, 4), { status: 206, headers }) })
    await assert.rejects(source.readRange(0, 4), /document-source-changed/)
  }
})
