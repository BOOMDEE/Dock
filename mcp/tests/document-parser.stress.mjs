import assert from 'node:assert/strict'
import { createDeflate, createDeflateRaw } from 'node:zlib'
import { parseDocumentContent } from '../document-parsers.mjs'

const LIMIT = 500 * 1024 * 1024
const encoder = new TextEncoder()

async function compress(chunks, raw) {
  const stream = raw ? createDeflateRaw({ level: 6 }) : createDeflate({ level: 6 })
  const parts = []
  let compressedBytes = 0
  stream.on('data', part => { parts.push(part); compressedBytes += part.byteLength })
  const finished = new Promise((resolve, reject) => {
    stream.once('end', resolve)
    stream.once('error', reject)
  })
  for (const chunk of chunks) {
    if (!stream.write(chunk)) await new Promise((resolve, reject) => {
      const onDrain = () => { stream.off('error', onError); resolve() }
      const onError = error => { stream.off('drain', onDrain); reject(error) }
      stream.once('drain', onDrain)
      stream.once('error', onError)
    })
  }
  stream.end()
  await finished
  return Buffer.concat(parts, compressedBytes)
}

function contentChunks(prefix, suffix, totalBytes) {
  const head = encoder.encode(prefix)
  const tail = encoder.encode(suffix)
  const middleBytes = totalBytes - head.byteLength - tail.byteLength
  assert.ok(middleBytes >= 0)
  const space = Buffer.alloc(64 * 1024, 0x20)
  const chunks = [head]
  for (let remaining = middleBytes; remaining > 0;) {
    const size = Math.min(remaining, space.byteLength)
    chunks.push(space.subarray(0, size))
    remaining -= size
  }
  chunks.push(tail)
  return chunks
}

async function makeZip(entries) {
  const locals = []
  const centrals = []
  let localOffset = 0
  for (const { name, chunks, size } of entries) {
    const nameBytes = Buffer.from(encoder.encode(name))
    const compressed = await compress(chunks, true)
    const local = Buffer.alloc(30 + nameBytes.length + compressed.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x800, 6)
    local.writeUInt16LE(8, 8)
    local.writeUInt32LE(compressed.length, 18)
    local.writeUInt32LE(size, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    nameBytes.copy(local, 30)
    compressed.copy(local, 30 + nameBytes.length)
    locals.push(local)

    const central = Buffer.alloc(46 + nameBytes.length)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x800, 8)
    central.writeUInt16LE(8, 10)
    central.writeUInt32LE(compressed.length, 20)
    central.writeUInt32LE(size, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt32LE(localOffset, 42)
    nameBytes.copy(central, 46)
    centrals.push(central)
    localOffset += local.length
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(centrals.length, 8)
  end.writeUInt16LE(centrals.length, 10)
  end.writeUInt32LE(centralSize, 12)
  end.writeUInt32LE(localOffset, 16)
  return Buffer.concat([...locals, ...centrals, end])
}

async function makePdf(totalBytes) {
  const streamChunks = contentChunks('% large comment\n', '\nBT /F1 12 Tf (ANCHOR&TAIL) Tj ET', totalBytes)
  const compressed = await compress(streamChunks, false)
  const header = encoder.encode(`%PDF-1.4\n1 0 obj\n<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`)
  const footer = encoder.encode('\nendstream\nendobj\n%%EOF')
  return Buffer.concat([header, compressed, footer])
}

async function assertAtLimit(label, extension, bytes) {
  const before = process.cpuUsage()
  const start = performance.now()
  const result = await parseDocumentContent(extension, bytes)
  const elapsed = performance.now() - start
  const cpu = process.cpuUsage(before)
  assert.ok(result.content.includes('ANCHOR&TAIL'), `${label} did not return the anchor`)
  console.log(`${label}: PASS expanded=${LIMIT} bytes, wall=${elapsed.toFixed(0)}ms, cpu=${((cpu.user + cpu.system) / 1000).toFixed(0)}ms, rss=${Math.round(process.memoryUsage().rss / 1024 / 1024)}MiB`)
}

const docxSuffix = '<w:p><w:r><w:t>ANCHOR&amp;TAIL</w:t></w:r></w:p></w:body></w:document>'
await assertAtLimit('DOCX exact limit', 'docx', await makeZip([{
  name: 'word/document.xml',
  chunks: contentChunks('<w:document><w:body>', docxSuffix, LIMIT),
  size: LIMIT,
}]))

const pptxSuffix = '<p:sp><a:p><a:r><a:t>ANCHOR&amp;TAIL</a:t></a:r></a:p></p:sp></p:sld>'
await assertAtLimit('PPTX exact limit', 'pptx', await makeZip([{
  name: 'ppt/slides/slide1.xml',
  chunks: contentChunks('<p:sld>', pptxSuffix, LIMIT),
  size: LIMIT,
}]))

const workbook = '<workbook xmlns:r="r"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>'
const rels = '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'
const sheetPrefix = '<worksheet><sheetData>'
const sheetSuffix = '<row r="1"><c r="A1" t="inlineStr"><is><t>ANCHOR&amp;TAIL</t></is></c></row></sheetData></worksheet>'
const metadataBytes = encoder.encode(workbook).length + encoder.encode(rels).length
const sheetBytes = LIMIT - metadataBytes
await assertAtLimit('XLSX exact limit', 'xlsx', await makeZip([
  { name: 'xl/workbook.xml', chunks: [encoder.encode(workbook)], size: encoder.encode(workbook).length },
  { name: 'xl/_rels/workbook.xml.rels', chunks: [encoder.encode(rels)], size: encoder.encode(rels).length },
  { name: 'xl/worksheets/sheet1.xml', chunks: contentChunks(sheetPrefix, sheetSuffix, sheetBytes), size: sheetBytes },
]),)

await assertAtLimit('PDF exact limit', 'pdf', await makePdf(LIMIT))
const overLimitPdf = await makePdf(LIMIT + 1)
const overLimitStart = performance.now()
await assert.rejects(() => parseDocumentContent('pdf', overLimitPdf), /document-expansion-too-large/)
console.log(`PDF limit + 1: PASS rejected in ${(performance.now() - overLimitStart).toFixed(0)}ms`)

const overLimitDocx = await makeZip([{
  name: 'word/document.xml',
  chunks: contentChunks('<w:document>', 'ANCHOR', LIMIT + 1),
  size: LIMIT + 1,
}])
await assert.rejects(() => parseDocumentContent('docx', overLimitDocx), /document-expansion-too-large/)
console.log('DOCX declared limit + 1: PASS rejected before decompression')
