import assert from 'node:assert/strict'
import { createDockRangeSource, MAX_DOCUMENT_FILE_BYTES, openPdfSession } from '../range-shards.mjs'

const totalBytes = MAX_DOCUMENT_FILE_BYTES
const etag = '"dock-500mib-virtual-pdf"'
const encoder = new TextEncoder()
const prefix = encoder.encode('%PDF-1.4\n%')
const pdfText = 'BT /F1 12 Tf 72 720 Td (Virtual 500 MiB PDF works) Tj ET'
const objectBodies = [
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [4 0 R] /Count 1 >>',
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>',
  `<< /Length ${encoder.encode(pdfText).length} >>\nstream\n${pdfText}\nendstream`,
]

function makeTail(bodyStart) {
  let body = ''
  const offsets = [0]
  for (let index = 0; index < objectBodies.length; index += 1) {
    offsets.push(bodyStart + encoder.encode(body).length)
    body += `${index + 1} 0 obj\n${objectBodies[index]}\nendobj\n`
  }
  const xrefAbsolute = bodyStart + encoder.encode(body).length
  body += `xref\n0 ${objectBodies.length + 1}\n0000000000 65535 f \n`
  for (let index = 1; index < offsets.length; index += 1) body += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`
  body += `trailer\n<< /Size ${objectBodies.length + 1} /Root 1 0 R >>\nstartxref\n${String(xrefAbsolute).padStart(9, '0')}\n%%EOF`
  return encoder.encode(body)
}

const provisionalTail = makeTail(0)
const bodyStart = totalBytes - provisionalTail.byteLength
const tail = makeTail(bodyStart)
assert.equal(tail.byteLength, provisionalTail.byteLength)
assert.ok(bodyStart > prefix.byteLength + 1)

function virtualRange(start, end) {
  const output = new Uint8Array(end - start).fill(0x61)
  const copyPart = (part, absoluteStart) => {
    const left = Math.max(start, absoluteStart)
    const right = Math.min(end, absoluteStart + part.byteLength)
    if (left < right) output.set(part.subarray(left - absoluteStart, right - absoluteStart), left - start)
  }
  copyPart(prefix, 0)
  output.fill(0x0a, Math.max(0, bodyStart - 1 - start), Math.min(output.byteLength, bodyStart - start))
  copyPart(tail, bodyStart)
  return output
}

let requestCount = 0
let fetchedBytes = 0
let largestRange = 0
const source = createDockRangeSource({
  path: 'stress/virtual-500mib.pdf',
  size: totalBytes,
  etag,
  fetchImpl: async (_url, init) => {
    assert.equal(init.headers['If-Match'], etag)
    const [, startText, endText] = init.headers.Range.match(/^bytes=(\d+)-(\d+)$/)
    const start = Number(startText)
    const end = Number(endText) + 1
    requestCount += 1
    fetchedBytes += end - start
    largestRange = Math.max(largestRange, end - start)
    return new Response(virtualRange(start, end), {
      status: 206,
      headers: { 'Content-Range': `bytes ${start}-${end - 1}/${totalBytes}`, 'Content-Length': String(end - start), ETag: etag },
    })
  },
})

const session = await openPdfSession(source)
try {
  assert.equal(session.pageCount, 1)
  const result = await session.extractPages(1, 1, 4096)
  assert.match(result.content, /Virtual 500 MiB PDF works/)
  assert.ok(requestCount > 0)
  assert.ok(largestRange <= 8 * 1024 * 1024)
  assert.ok(fetchedBytes < 16 * 1024 * 1024, `Range reads should stay sparse, got ${fetchedBytes} bytes`)
  console.log(`500 MiB sparse PDF Range stress: PASS source=${totalBytes} bytes, ranges=${requestCount}, fetched=${fetchedBytes} bytes, largestRange=${largestRange} bytes`)
} finally {
  await session.close()
}
