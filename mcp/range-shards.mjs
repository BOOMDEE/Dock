import { signShardPayload } from './shard-auth.mjs'

export const DOCK_ORIGIN = 'https://dock.boomdee.dpdns.org'
export const MAX_DOCUMENT_FILE_BYTES = 500 * 1024 * 1024
export const MAX_DOCUMENT_EXPANDED_BYTES = 500 * 1024 * 1024
export const MAX_DOCUMENT_TEXT_BYTES = 128 * 1024
export const MAX_PDF_RANGE_REQUESTS = 4096
export const MAX_PDF_RANGE_BYTES = 32 * 1024 * 1024
export const MAX_ZIP_ENTRIES = 2000
export const MAX_ZIP_DIRECTORY_BYTES = 8 * 1024 * 1024
export const MAX_SHARD_BODY_BYTES = 4 * 1024 * 1024
export const MAX_XML_TAG_BYTES = 64 * 1024
export const PARSER_WORKERS = [
  'dock-mcp-pdf-worker',
  'dock-mcp-word-worker',
  'dock-mcp-slides-worker',
  'dock-mcp-sheets-worker',
]

const encoder = new TextEncoder()

function parseFailure() {
  throw new Error('document-parse-failed')
}

function strongEtag(value) {
  return typeof value === 'string' && value.length > 1 && value.length <= 256 && !value.startsWith('W/')
}

export function createDockRangeSource({ path, size, etag, fetchImpl = fetch }) {
  if (typeof path !== 'string' || !path || path.length > 1024 || /[\\\u0000-\u001f\u007f]/.test(path)
      || path.split('/').some(part => !part || part === '.' || part === '..' || part.toLowerCase() === '.password')
      || !Number.isSafeInteger(size) || size <= 0 || size > MAX_DOCUMENT_FILE_BYTES || !strongEtag(etag)) {
    throw new Error('document-parse-failed')
  }
  const url = new URL('/api/raw/', DOCK_ORIGIN)
  url.searchParams.set('path', `/${path}`)

  async function openRange(start, endExclusive, { signal } = {}) {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(endExclusive) || start < 0 || endExclusive <= start || endExclusive > size) {
      throw new Error('document-parse-failed')
    }
    const expectedLength = endExclusive - start
    const response = await fetchImpl(url.toString(), {
      method: 'GET',
      headers: {
        Accept: '*/*',
        Range: `bytes=${start}-${endExclusive - 1}`,
        'If-Match': etag,
      },
      redirect: 'manual',
      signal,
    })
    const expectedRange = `bytes ${start}-${endExclusive - 1}/${size}`
    if (response.status !== 206 || response.headers.get('Content-Range') !== expectedRange
        || response.headers.get('ETag') !== etag) {
      await response.body?.cancel().catch(() => {})
      throw new Error('document-source-changed')
    }
    const contentLength = Number(response.headers.get('Content-Length'))
    if (Number.isFinite(contentLength) && contentLength !== expectedLength) {
      await response.body?.cancel().catch(() => {})
      throw new Error('document-source-changed')
    }
    return response
  }

  async function readRange(start, endExclusive, maxBytes = MAX_ZIP_DIRECTORY_BYTES + 65557, { signal } = {}) {
    const length = endExclusive - start
    if (!Number.isSafeInteger(length) || length <= 0 || length > maxBytes) throw new Error('document-parse-failed')
    const response = await openRange(start, endExclusive, { signal })
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength !== length || response.headers.get('ETag') !== etag) throw new Error('document-source-changed')
    return bytes
  }

  return { path, size, etag, openRange, readRange }
}

class TextLimit {
  constructor(maxBytes) {
    this.maxBytes = Number.isSafeInteger(maxBytes) ? Math.max(0, Math.min(maxBytes, MAX_DOCUMENT_TEXT_BYTES)) : MAX_DOCUMENT_TEXT_BYTES
    this.parts = []
    this.byteLength = 0
    this.truncated = false
    this.lastCharacter = ''
  }

  get value() { return this.parts.join('') }
  get atLimit() { return this.byteLength >= this.maxBytes }

  append(value) {
    if (!value || this.truncated) return false
    let accepted = ''
    for (const character of value) {
      const point = character.codePointAt(0)
      const bytes = point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4
      if (this.byteLength + bytes > this.maxBytes) {
        this.truncated = true
        break
      }
      accepted += character
      this.byteLength += bytes
    }
    if (accepted) {
      this.parts.push(accepted)
      this.lastCharacter = accepted.at(-1)
    }
    if (this.byteLength >= this.maxBytes) this.truncated = true
    return !this.truncated
  }
}

class DOMMatrixShim {
  constructor(value) {
    const values = Array.isArray(value) ? value : [1, 0, 0, 1, 0, 0]
    this.a = Number(values[0] ?? 1)
    this.b = Number(values[1] ?? 0)
    this.c = Number(values[2] ?? 0)
    this.d = Number(values[3] ?? 1)
    this.e = Number(values[4] ?? 0)
    this.f = Number(values[5] ?? 0)
    this.is2D = true
    this.isIdentity = this.a === 1 && this.b === 0 && this.c === 0 && this.d === 1 && this.e === 0 && this.f === 0
  }

  static fromMatrix(value) { return new DOMMatrixShim(value ? [value.a, value.b, value.c, value.d, value.e, value.f] : undefined) }
  multiply(other) { return new DOMMatrixShim([this.a * other.a + this.c * other.b, this.b * other.a + this.d * other.b, this.a * other.c + this.c * other.d, this.b * other.c + this.d * other.d, this.a * other.e + this.c * other.f + this.e, this.b * other.e + this.d * other.f + this.f]) }
  multiplySelf(other) { Object.assign(this, this.multiply(other)); return this }
  preMultiplySelf(other) { Object.assign(this, new DOMMatrixShim([other.a, other.b, other.c, other.d, other.e, other.f]).multiply(this)); return this }
  translate(x = 0, y = 0) { return this.multiply(new DOMMatrixShim([1, 0, 0, 1, x, y])) }
  translateSelf(x = 0, y = 0) { Object.assign(this, this.translate(x, y)); return this }
  scale(x = 1, y = x) { return this.multiply(new DOMMatrixShim([x, 0, 0, y, 0, 0])) }
  scaleSelf(x = 1, y = x) { Object.assign(this, this.scale(x, y)); return this }
  rotate(angle = 0) { const r = angle * Math.PI / 180; return this.multiply(new DOMMatrixShim([Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0])) }
  rotateSelf(angle = 0) { Object.assign(this, this.rotate(angle)); return this }
  inverse() {
    const determinant = this.a * this.d - this.b * this.c
    if (!determinant) return new DOMMatrixShim([Infinity, Infinity, Infinity, Infinity, Infinity, Infinity])
    return new DOMMatrixShim([this.d / determinant, -this.b / determinant, -this.c / determinant, this.a / determinant, (this.c * this.f - this.d * this.e) / determinant, (this.b * this.e - this.a * this.f) / determinant])
  }
  invertSelf() { Object.assign(this, this.inverse()); return this }
  transformPoint(point = {}) { return { x: this.a * (point.x ?? 0) + this.c * (point.y ?? 0) + this.e, y: this.b * (point.x ?? 0) + this.d * (point.y ?? 0) + this.f, z: point.z ?? 0, w: point.w ?? 1 } }
}

let pdfjsPromise
async function getPdfJs() {
  if (!globalThis.DOMMatrix) globalThis.DOMMatrix = DOMMatrixShim
  if (!globalThis.Path2D) globalThis.Path2D = class Path2DShim {}
  if (!globalThis.ImageData) globalThis.ImageData = class ImageDataShim {}
  pdfjsPromise ||= Promise.all([
    import('pdfjs-dist/build/pdf.mjs'),
    import('pdfjs-dist/build/pdf.worker.mjs'),
  ]).then(([pdfjs, worker]) => {
    globalThis.pdfjsWorker = globalThis.pdfjsWorker || { WorkerMessageHandler: worker.WorkerMessageHandler }
    return pdfjs
  })
  return pdfjsPromise
}

export async function openPdfSession(source, { fetchImpl = fetch, maxRequests = MAX_PDF_RANGE_REQUESTS } = {}) {
  const pdfjs = await getPdfJs()
  const failures = []
  const pending = new Set()
  const controller = new AbortController()
  let rejectFailure
  const failureSignal = new Promise((_, reject) => { rejectFailure = reject })
  failureSignal.catch(() => {})
  let state = 'active'
  let requestCount = 0
  let loading
  let destroyPromise

  function destroyLoading() {
    if (!loading) return Promise.resolve()
    destroyPromise ||= loading.destroy().catch(() => {})
    return destroyPromise
  }

  function fail(error) {
    if (state !== 'active') return
    failures.push(error)
    state = 'failed'
    controller.abort()
    rejectFailure(error)
    queueMicrotask(() => { void destroyLoading() })
  }

  async function settlePending() {
    while (pending.size) await Promise.allSettled([...pending])
  }

  class RangeTransport extends pdfjs.PDFDataRangeTransport {
    constructor() { super(source.size, new Uint8Array(), false) }
    requestDataRange(begin, end) {
      if (state !== 'active') return
      requestCount += 1
      const rangeBytes = end - begin
      if (requestCount > maxRequests || rangeBytes > MAX_PDF_RANGE_BYTES) {
        const reason = requestCount > maxRequests ? 'request-count' : 'range-size'
        fail(new Error('document-range-limit', { cause: { reason, requestCount, rangeBytes, begin, end, maxRequests } }))
        return
      }
      const promise = source.readRange(begin, end, MAX_PDF_RANGE_BYTES, { signal: controller.signal })
        .then(bytes => {
          if (state === 'active') this.onDataRange(begin, bytes)
        })
        .catch(fail)
        .finally(() => pending.delete(promise))
      pending.add(promise)
    }
    abort() {
      if (state === 'active') state = 'closed'
      controller.abort()
    }
  }

  const transport = new RangeTransport()
  loading = pdfjs.getDocument({
    range: transport,
    rangeChunkSize: 1024 * 1024,
    disableStream: true,
    disableAutoFetch: true,
    useWorkerFetch: false,
    isEvalSupported: false,
    verbosity: 0,
  })
  let document
  try {
    document = await Promise.race([loading.promise, failureSignal])
  } catch {
    if (state === 'active') {
      state = 'failed'
      controller.abort()
    }
    void destroyLoading()
    throw failures[0] || new Error('document-parse-failed')
  }

  return {
    pageCount: document.numPages,
    async extractPages(pageStart, pageEnd, maxBytes = MAX_DOCUMENT_TEXT_BYTES) {
      if (!Number.isSafeInteger(pageStart) || !Number.isSafeInteger(pageEnd) || pageStart < 1 || pageEnd < pageStart || pageEnd > document.numPages) {
        throw new Error('document-parse-failed')
      }
      const output = new TextLimit(maxBytes)
      try {
        for (let pageNumber = pageStart; pageNumber <= pageEnd && !output.truncated; pageNumber += 1) {
          const page = await Promise.race([document.getPage(pageNumber), failureSignal])
          const content = await Promise.race([page.getTextContent({ includeMarkedContent: false }), failureSignal])
          if (pageNumber > pageStart) output.append('\n')
          output.append(`Page ${pageNumber}\n`)
          for (const item of content.items) {
            if (typeof item.str !== 'string') continue
            output.append(item.str)
            output.append(item.hasEOL ? '\n' : ' ')
            if (output.truncated) break
          }
          page.cleanup()
        }
      } catch (error) {
        if (state === 'active') {
          state = 'failed'
          controller.abort()
        }
        void destroyLoading()
        throw failures[0] || error
      }
      await settlePending()
      if (failures.length) throw failures[0]
      return { content: output.value.trim(), truncated: output.truncated }
    },
    async close() {
      const failed = state === 'failed'
      if (state === 'active') state = 'closed'
      controller.abort()
      if (failed) {
        void destroyLoading()
        return
      }
      await destroyLoading()
      await settlePending()
    },
  }
}

export async function parsePdfShard(source, pageStart, pageEnd, maxBytes = MAX_DOCUMENT_TEXT_BYTES) {
  const session = await openPdfSession(source)
  try {
    const result = await session.extractPages(pageStart, pageEnd, maxBytes)
    return { ...result, pageCount: session.pageCount }
  } finally {
    await session.close()
  }
}

function decodeXml(value) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, entity) => {
    if (entity[0] !== '#') return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[entity.toLowerCase()] ?? match
    const hex = entity[1]?.toLowerCase() === 'x'
    const point = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10)
    try { return Number.isFinite(point) && point >= 0 && point <= 0x10ffff ? String.fromCodePoint(point) : '\ufffd' } catch { return '\ufffd' }
  })
}

function findTagEnd(source, start) {
  let quote = ''
  for (let index = start; index < source.length; index += 1) {
    const character = source[index]
    if (quote) {
      if (character === quote) quote = ''
    } else if (character === '"' || character === "'") quote = character
    else if (character === '>') return index
  }
  return -1
}

class XmlTextExtractor {
  constructor(output) {
    this.output = output
    this.decoder = new TextDecoder()
    this.buffer = ''
    this.captureTag = null
    this.expandedBytes = 0
  }

  emitText(value) {
    if (!value || !this.captureTag) return !this.output.truncated
    return this.output.append(decodeXml(value))
  }

  feed(bytes, final = false) {
    this.buffer += this.decoder.decode(bytes, { stream: !final })
    if (final) this.buffer += this.decoder.decode()
    while (!this.output.truncated) {
      if (this.captureTag) {
        const close = new RegExp(`</(?:[\\w.-]+:)?${this.captureTag}\\s*>`, 'i').exec(this.buffer)
        if (!close) {
          const keep = Math.min(this.buffer.length, this.captureTag.length + 16)
          const safeEnd = this.buffer.length - keep
          if (safeEnd > 0) {
            if (!this.emitText(this.buffer.slice(0, safeEnd))) return false
            this.buffer = this.buffer.slice(safeEnd)
          }
          break
        }
        if (!this.emitText(this.buffer.slice(0, close.index))) return false
        this.buffer = this.buffer.slice(close.index + close[0].length)
        this.captureTag = null
        continue
      }

      const open = this.buffer.indexOf('<')
      if (open < 0) {
        this.buffer = final ? '' : this.buffer.slice(-16)
        break
      }
      if (open > 0) this.buffer = this.buffer.slice(open)
      if (this.buffer.startsWith('<!--')) {
        const end = this.buffer.indexOf('-->', 4)
        if (end < 0) break
        this.buffer = this.buffer.slice(end + 3)
        continue
      }
      if (this.buffer.startsWith('<![CDATA[')) {
        const end = this.buffer.indexOf(']]>', 9)
        if (end < 0) break
        if (this.captureTag && !this.emitText(this.buffer.slice(9, end))) return false
        this.buffer = this.buffer.slice(end + 3)
        continue
      }
      const end = findTagEnd(this.buffer, 1)
      if (end < 0) {
        if (this.buffer.length > MAX_XML_TAG_BYTES) parseFailure()
        break
      }
      const raw = this.buffer.slice(1, end).trim()
      this.buffer = this.buffer.slice(end + 1)
      const closing = raw.startsWith('/')
      const match = raw.match(/^\/?\s*([\w.-]+(?::[\w.-]+)?)/)
      if (!match) continue
      const localName = match[1].split(':').pop().toLowerCase()
      const selfClosing = !closing && /\/\s*$/.test(raw)
      if (!closing && !selfClosing && (localName === 't' || localName === 'v')) this.captureTag = localName
      else if (closing && localName === 'p') this.output.append('\n')
      else if (closing && localName === 'row') this.output.append('\n')
      else if (closing && localName === 'c') this.output.append('\t')
    }
    if (this.buffer.length > MAX_XML_TAG_BYTES + 32) parseFailure()
    if (final && this.captureTag && !this.output.truncated) parseFailure()
    return !this.output.truncated
  }
}

async function readLocalDataStart(source, entry) {
  const localHeader = await source.readRange(entry.localOffset, entry.localOffset + 30, 30)
  const view = new DataView(localHeader.buffer, localHeader.byteOffset, localHeader.byteLength)
  if (view.getUint32(0, true) !== 0x04034b50) parseFailure()
  const flags = view.getUint16(6, true)
  const method = view.getUint16(8, true)
  const nameLength = view.getUint16(26, true)
  const extraLength = view.getUint16(28, true)
  if ((flags & 1) || method !== entry.method || nameLength < 1 || nameLength > 65535 || extraLength > 65535) parseFailure()
  const headerEnd = entry.localOffset + 30 + nameLength + extraLength
  if (headerEnd + entry.compressedSize > source.size) parseFailure()
  const nameBytes = await source.readRange(entry.localOffset + 30, entry.localOffset + 30 + nameLength, 65535)
  const localName = new TextDecoder().decode(nameBytes)
  if (localName !== entry.name) parseFailure()
  return headerEnd
}

async function parseZipTextEntry(source, entry, maxBytes) {
  if (!entry || !['xml'].includes(entry.name.split('.').pop()?.toLowerCase()) || (entry.method !== 0 && entry.method !== 8)
      || (entry.flags & 1) || entry.uncompressedSize > MAX_DOCUMENT_EXPANDED_BYTES) parseFailure()
  const dataStart = await readLocalDataStart(source, entry)
  const dataEnd = dataStart + entry.compressedSize
  if (dataEnd > source.size) parseFailure()
  const response = entry.compressedSize ? await source.openRange(dataStart, dataEnd) : null
  let stream = response?.body || new ReadableStream({ start(controller) { controller.close() } })
  if (entry.method === 8) stream = stream.pipeThrough(new DecompressionStream('deflate-raw'))
  const reader = stream.getReader()
  const output = new TextLimit(maxBytes)
  const extractor = new XmlTextExtractor(output)
  const label = entry.label || entry.name
  output.append(`${label}\n`)
  let expanded = 0
  let stopped = false
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      expanded += value.byteLength
      if (expanded > entry.uncompressedSize || expanded > MAX_DOCUMENT_EXPANDED_BYTES) throw new Error('document-expansion-too-large')
      extractor.expandedBytes += value.byteLength
      if (!extractor.feed(value)) {
        stopped = true
        await reader.cancel().catch(() => {})
        break
      }
    }
  } catch (error) {
    if (error?.message === 'document-expansion-too-large') throw error
    throw new Error('document-parse-failed')
  } finally {
    reader.releaseLock()
    if (response && stopped) await response.body?.cancel().catch(() => {})
  }
  if (!stopped && expanded !== entry.uncompressedSize) parseFailure()
  if (!stopped) extractor.feed(new Uint8Array(), true)
  return { order: entry.order, path: entry.name, content: output.value.trim(), truncated: output.truncated || stopped, expandedBytes: expanded }
}

export async function parseZipEntryTasks(source, entries, maxBytes = MAX_DOCUMENT_TEXT_BYTES) {
  if (!Array.isArray(entries) || !entries.length || entries.length > MAX_ZIP_ENTRIES) parseFailure()
  const results = []
  let expandedBytes = 0
  let truncated = false
  for (const entry of entries) {
    if (truncated) break
    const result = await parseZipTextEntry(source, entry, Math.max(0, maxBytes - new TextEncoder().encode(results.map(item => item.content).join('\n')).byteLength))
    expandedBytes += result.expandedBytes
    if (expandedBytes > MAX_DOCUMENT_EXPANDED_BYTES) throw new Error('document-expansion-too-large')
    truncated ||= result.truncated
    results.push(result)
  }
  return { results, truncated: truncated || results.length < entries.length, expandedBytes }
}

export async function parseZipDirectory(source) {
  if (source.size < 22) parseFailure()
  const tailStart = Math.max(0, source.size - 65557)
  const tail = await source.readRange(tailStart, source.size, 65557)
  const tailView = new DataView(tail.buffer, tail.byteOffset, tail.byteLength)
  let eocd = -1
  for (let offset = tail.length - 22; offset >= Math.max(0, tail.length - 65557); offset -= 1) {
    if (tailView.getUint32(offset, true) === 0x06054b50) {
      const commentLength = tailView.getUint16(offset + 20, true)
      if (offset + 22 + commentLength === tail.length) { eocd = offset; break }
    }
  }
  if (eocd < 0) parseFailure()
  const disk = tailView.getUint16(eocd + 4, true)
  const directoryDisk = tailView.getUint16(eocd + 6, true)
  const diskEntries = tailView.getUint16(eocd + 8, true)
  const entryCount = tailView.getUint16(eocd + 10, true)
  const directorySize = tailView.getUint32(eocd + 12, true)
  const directoryOffset = tailView.getUint32(eocd + 16, true)
  const eocdAbsolute = tailStart + eocd
  if (disk !== 0 || directoryDisk !== 0 || diskEntries !== entryCount || entryCount < 1 || entryCount > MAX_ZIP_ENTRIES
      || directorySize === 0xffffffff || directoryOffset === 0xffffffff || directorySize > MAX_ZIP_DIRECTORY_BYTES
      || directoryOffset + directorySize > eocdAbsolute) parseFailure()
  const directory = directoryOffset >= tailStart && directoryOffset + directorySize <= source.size
    ? tail.subarray(directoryOffset - tailStart, directoryOffset - tailStart + directorySize)
    : await source.readRange(directoryOffset, directoryOffset + directorySize, MAX_ZIP_DIRECTORY_BYTES)
  if (directory.byteLength !== directorySize) parseFailure()
  const view = new DataView(directory.buffer, directory.byteOffset, directory.byteLength)
  const decoder = new TextDecoder()
  const entries = []
  const names = new Set()
  let offset = 0
  for (let index = 0; index < entryCount; index += 1) {
    if (offset + 46 > directory.length || view.getUint32(offset, true) !== 0x02014b50) parseFailure()
    const flags = view.getUint16(offset + 8, true)
    const method = view.getUint16(offset + 10, true)
    const compressedSize = view.getUint32(offset + 20, true)
    const uncompressedSize = view.getUint32(offset + 24, true)
    const nameLength = view.getUint16(offset + 28, true)
    const extraLength = view.getUint16(offset + 30, true)
    const commentLength = view.getUint16(offset + 32, true)
    const localOffset = view.getUint32(offset + 42, true)
    const nameStart = offset + 46
    const nameEnd = nameStart + nameLength
    if (nameEnd + extraLength + commentLength > directory.length || (flags & 1) || compressedSize === 0xffffffff
        || uncompressedSize === 0xffffffff || localOffset === 0xffffffff || (method !== 0 && method !== 8)) parseFailure()
    const name = decoder.decode(directory.subarray(nameStart, nameEnd))
    if (!name || name.length > 1024 || name.startsWith('/') || name.includes('\\') || /[\u0000-\u001f\u007f]/.test(name)
        || name.split('/').some(part => part === '..') || names.has(name)) parseFailure()
    names.add(name)
    if (!name.endsWith('/')) entries.push({ name, flags, method, compressedSize, uncompressedSize, localOffset, order: entries.length })
    offset = nameEnd + extraLength + commentLength
  }
  if (offset !== directory.length) parseFailure()
  return entries
}

export function selectOfficeEntries(entries, extension) {
  let selected
  if (extension === 'docx' || extension === 'docm') {
    selected = entries.filter(entry => entry.name === 'word/document.xml').map(entry => ({ ...entry, label: 'Document' }))
  } else if (extension === 'pptx' || extension === 'pptm') {
    selected = entries.filter(entry => /^ppt\/slides\/slide\d+\.xml$/i.test(entry.name))
      .sort((left, right) => Number(left.name.match(/slide(\d+)/i)[1]) - Number(right.name.match(/slide(\d+)/i)[1]))
      .map((entry, index) => ({ ...entry, order: index, label: `Slide ${entry.name.match(/slide(\d+)/i)[1]}` }))
  } else if (extension === 'xlsx' || extension === 'xlsm') {
    selected = entries.filter(entry => entry.name === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/i.test(entry.name))
      .sort((left, right) => left.name === 'xl/sharedStrings.xml' ? -1 : right.name === 'xl/sharedStrings.xml' ? 1
        : Number(left.name.match(/sheet(\d+)/i)?.[1] || 0) - Number(right.name.match(/sheet(\d+)/i)?.[1] || 0))
      .map((entry, index) => ({ ...entry, order: index, label: entry.name === 'xl/sharedStrings.xml' ? 'Shared strings' : `Worksheet ${entry.name}` }))
  } else parseFailure()
  if (!selected.length) parseFailure()
  const expanded = selected.reduce((sum, entry) => sum + entry.uncompressedSize, 0)
  if (!Number.isSafeInteger(expanded) || expanded > MAX_DOCUMENT_EXPANDED_BYTES) throw new Error('document-expansion-too-large')
  return selected
}

function outputResult(segments, truncated, maxBytes = MAX_DOCUMENT_TEXT_BYTES) {
  const output = new TextLimit(maxBytes)
  for (const segment of segments) {
    if (output.truncated) break
    if (output.value) output.append('\n\n')
    output.append(segment)
  }
  return { content: output.value.trim(), truncated: truncated || output.truncated }
}

export async function dispatchShards({ extension, path, size, etag, env, fetchImpl = fetch }) {
  const source = createDockRangeSource({ path, size, etag, fetchImpl })
  const subdomain = typeof env?.WORKERS_SUBDOMAIN === 'string' ? env.WORKERS_SUBDOMAIN.trim() : ''
  const secret = env?.SHARD_HMAC_SECRET
  if (!/^[a-z0-9-]{2,63}$/i.test(subdomain) || typeof secret !== 'string' || secret.length < 32) throw new Error('document-parser-unavailable')
  const workerCount = PARSER_WORKERS.length + 1

  async function callWorker(workerIndex, payload) {
    const { body, signature } = await signShardPayload(payload, secret)
    if (encoder.encode(body).byteLength > MAX_SHARD_BODY_BYTES) throw new Error('document-parse-failed')
    const script = PARSER_WORKERS[workerIndex - 1]
    let response
    try {
      response = await fetchImpl(`https://${script}.${subdomain}.workers.dev/shard`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Dock-Shard-Signature': signature },
        body,
        redirect: 'manual',
      })
    } catch {
      throw new Error('document-parser-unavailable')
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      const error = response.status === 409 ? 'document-source-changed'
        : response.status === 413 ? 'document-expansion-too-large'
          : response.status === 404 || response.status >= 500 ? 'document-parser-unavailable' : 'document-parse-failed'
      throw new Error(error)
    }
    const responseLength = Number(response.headers.get('Content-Length'))
    if (Number.isFinite(responseLength) && responseLength > MAX_SHARD_BODY_BYTES + 64 * 1024) {
      await response.body?.cancel().catch(() => {})
      throw new Error('document-parse-failed')
    }
    const chunks = []
    let total = 0
    const reader = response.body?.getReader()
    if (!reader) throw new Error('document-parse-failed')
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > MAX_SHARD_BODY_BYTES + 64 * 1024) {
          await reader.cancel().catch(() => {})
          throw new Error('document-parse-failed')
        }
        chunks.push(value)
      }
    } finally {
      reader.releaseLock()
    }
    const responseBytes = new Uint8Array(total)
    let responseOffset = 0
    for (const chunk of chunks) {
      responseBytes.set(chunk, responseOffset)
      responseOffset += chunk.byteLength
    }
    let result
    try { result = JSON.parse(new TextDecoder().decode(responseBytes)) } catch { throw new Error('document-parse-failed') }
    if (!result || typeof result.truncated !== 'boolean') throw new Error('document-parse-failed')
    if (payload.type === 'pdf-pages') {
      if (typeof result.content !== 'string' || !Number.isSafeInteger(result.pageCount) || result.pageCount < 1) throw new Error('document-parse-failed')
    } else if (!Array.isArray(result.results) || result.results.length > payload.entries.length
        || result.results.some(item => !item || !Number.isSafeInteger(item.order) || typeof item.path !== 'string'
          || typeof item.content !== 'string' || typeof item.truncated !== 'boolean')) {
      throw new Error('document-parse-failed')
    }
    return result
  }

  if (extension === 'pdf') {
    const session = await openPdfSession(source, { fetchImpl })
    try {
      const pageCount = session.pageCount
      if (!Number.isSafeInteger(pageCount) || pageCount < 1) parseFailure()
      const activeWorkers = Math.min(workerCount, pageCount)
      const budget = Math.ceil(MAX_DOCUMENT_TEXT_BYTES / activeWorkers)
      const tasks = Array.from({ length: activeWorkers }, (_, workerIndex) => {
        const pageStart = Math.floor(workerIndex * pageCount / activeWorkers) + 1
        const pageEnd = Math.floor((workerIndex + 1) * pageCount / activeWorkers)
        return { workerIndex, pageStart, pageEnd }
      })
      const pending = tasks.map(task => task.workerIndex === 0
        ? session.extractPages(task.pageStart, task.pageEnd, budget)
        : callWorker(task.workerIndex, { type: 'pdf-pages', path, sourceSize: size, etag, pageStart: task.pageStart, pageEnd: task.pageEnd, maxOutputBytes: budget }))
      const results = await Promise.all(pending)
      const content = outputResult(results.map(result => result.content), results.some(result => result.truncated))
      return { ...content, pageCount, processingWorkers: activeWorkers }
    } finally {
      await session.close()
    }
  }

  const directory = await parseZipDirectory(source)
  const entries = selectOfficeEntries(directory, extension)
  const activeWorkers = Math.min(workerCount, entries.length)
  const budget = Math.ceil(MAX_DOCUMENT_TEXT_BYTES / activeWorkers)
  const groups = Array.from({ length: activeWorkers }, () => [])
  const projected = Array(activeWorkers).fill(0)
  for (const entry of [...entries].sort((left, right) => right.uncompressedSize - left.uncompressedSize)) {
    let target = 0
    for (let index = 1; index < activeWorkers; index += 1) if (projected[index] < projected[target]) target = index
    groups[target].push(entry)
    projected[target] += entry.uncompressedSize
  }
  for (const group of groups) group.sort((left, right) => left.order - right.order)
  const pending = groups.map((group, workerIndex) => {
    if (!group.length) return Promise.resolve({ results: [], truncated: false })
    return workerIndex === 0
      ? parseZipEntryTasks(source, group, budget)
      : callWorker(workerIndex, { type: 'zip-entries', path, sourceSize: size, etag, entries: group, maxOutputBytes: budget })
  })
  const shardResults = await Promise.all(pending)
  const ordered = shardResults.flatMap(result => result.results || []).sort((left, right) => left.order - right.order)
  if (!ordered.length) parseFailure()
  const combined = outputResult(ordered.map(item => item.content), shardResults.some(result => result.truncated || result.results?.some(entry => entry.truncated)))
  return { ...combined, expandedBytes: entries.reduce((sum, entry) => sum + entry.uncompressedSize, 0), processingWorkers: activeWorkers }
}

export async function parseShardPayload(payload, { fetchImpl = fetch } = {}) {
  const source = createDockRangeSource({ path: payload.path, size: payload.sourceSize, etag: payload.etag, fetchImpl })
  if (payload.type === 'pdf-pages') {
    if (!Number.isSafeInteger(payload.pageStart) || !Number.isSafeInteger(payload.pageEnd) || payload.pageStart < 1 || payload.pageEnd < payload.pageStart
        || !Number.isSafeInteger(payload.maxOutputBytes) || payload.maxOutputBytes < 1 || payload.maxOutputBytes > MAX_DOCUMENT_TEXT_BYTES) parseFailure()
    return parsePdfShard(source, payload.pageStart, payload.pageEnd, payload.maxOutputBytes)
  }
  if (payload.type === 'zip-entries') {
    if (!Number.isSafeInteger(payload.maxOutputBytes) || payload.maxOutputBytes < 1 || payload.maxOutputBytes > MAX_DOCUMENT_TEXT_BYTES) parseFailure()
    const entries = payload.entries
    if (!Array.isArray(entries) || !entries.length || entries.length > MAX_ZIP_ENTRIES) parseFailure()
    for (const entry of entries) {
      if (!entry || typeof entry.name !== 'string' || entry.name.length > 1024 || !Number.isSafeInteger(entry.localOffset)
          || !Number.isSafeInteger(entry.compressedSize) || !Number.isSafeInteger(entry.uncompressedSize)
          || !Number.isSafeInteger(entry.order) || ![0, 8].includes(entry.method) || (entry.flags & 1)
          || entry.localOffset < 0 || entry.compressedSize < 0 || entry.uncompressedSize < 0 || entry.localOffset + entry.compressedSize > source.size) parseFailure()
    }
    return parseZipEntryTasks(source, entries, payload.maxOutputBytes)
  }
  parseFailure()
}
