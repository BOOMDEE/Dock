const MAX_DOCUMENT_EXPANDED_BYTES = 500 * 1024 * 1024
const MAX_DOCUMENT_TEXT_BYTES = 128 * 1024
const MAX_XML_TAG_BYTES = 64 * 1024
const MAX_METADATA_XML_BYTES = 1024 * 1024
const MAX_XLSX_CELLS = 20000
const MAX_XLSX_ROWS = 20000
const MAX_XLSX_SHARED_STRING_INDEX = 200000
const MAX_PDF_CMAP_BYTES = 2 * 1024 * 1024
const MAX_PDF_TOKEN_BYTES = 256 * 1024
const MAX_PDF_OPERANDS = 8192
const MAX_PDF_OPERAND_BYTES = 512 * 1024

function parseFailure() {
  throw new Error('document-parse-failed')
}

class LimitedText {
  constructor(maxBytes = MAX_DOCUMENT_TEXT_BYTES) {
    this.maxBytes = maxBytes
    this.byteLength = 0
    this.parts = []
    this.truncated = false
    this.lastCharacter = ''
  }

  get remaining() {
    return this.maxBytes - this.byteLength
  }

  get atLimit() {
    return this.byteLength >= this.maxBytes
  }

  get value() {
    return this.parts.join('')
  }

  markTruncated() {
    this.truncated = true
  }

  append(value) {
    if (!value || this.truncated) return !this.truncated
    let accepted = ''
    for (const character of value) {
      const point = character.codePointAt(0)
      const size = point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4
      if (this.byteLength + size > this.maxBytes) {
        this.truncated = true
        break
      }
      accepted += character
      this.byteLength += size
    }
    if (accepted) {
      this.parts.push(accepted)
      this.lastCharacter = accepted.at(-1)
    }
    return !this.truncated
  }

  result(trim = true) {
    const value = this.value
    return { content: trim ? value.trim() : value, truncated: this.truncated }
  }
}

function appendBounded(target, value, maxBytes) {
  if (!value) return { value: target, truncated: false }
  let output = target
  let size = new TextEncoder().encode(output).byteLength
  let truncated = false
  for (const character of value) {
    const point = character.codePointAt(0)
    const characterSize = point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4
    if (size + characterSize > maxBytes) {
      truncated = true
      break
    }
    output += character
    size += characterSize
  }
  return { value: output, truncated }
}

const LATIN1_DECODER = new TextDecoder('latin1')
const WINDOWS_1252_C1 = new Map([
  [0x20ac, 0x80], [0x0081, 0x81], [0x201a, 0x82], [0x0192, 0x83], [0x201e, 0x84], [0x2026, 0x85], [0x2020, 0x86], [0x2021, 0x87],
  [0x02c6, 0x88], [0x2030, 0x89], [0x0160, 0x8a], [0x2039, 0x8b], [0x0152, 0x8c], [0x008d, 0x8d], [0x017d, 0x8e], [0x008f, 0x8f],
  [0x0090, 0x90], [0x2018, 0x91], [0x2019, 0x92], [0x201c, 0x93], [0x201d, 0x94], [0x2022, 0x95], [0x2013, 0x96], [0x2014, 0x97],
  [0x02dc, 0x98], [0x2122, 0x99], [0x0161, 0x9a], [0x203a, 0x9b], [0x0153, 0x9c], [0x009d, 0x9d], [0x017e, 0x9e], [0x0178, 0x9f],
])
const WINDOWS_1252_C1_PATTERN = new RegExp(`[${[...WINDOWS_1252_C1.keys()].map(point => String.fromCharCode(point)).join('')}]`, 'g')

function binaryString(bytes) {
  return LATIN1_DECODER.decode(bytes).replace(WINDOWS_1252_C1_PATTERN, character => String.fromCharCode(WINDOWS_1252_C1.get(character.charCodeAt(0))))
}

function parseZipDirectory(bytes) {
  if (bytes.length < 22) parseFailure()
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const minimum = Math.max(0, bytes.length - 65557)
  let endOffset = -1
  for (let offset = bytes.length - 22; offset >= minimum; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      endOffset = offset
      break
    }
  }
  if (endOffset < 0) parseFailure()
  const disk = view.getUint16(endOffset + 4, true)
  const directoryDisk = view.getUint16(endOffset + 6, true)
  const diskEntries = view.getUint16(endOffset + 8, true)
  const entryCount = view.getUint16(endOffset + 10, true)
  const directorySize = view.getUint32(endOffset + 12, true)
  const directoryOffset = view.getUint32(endOffset + 16, true)
  if (disk !== 0 || directoryDisk !== 0 || diskEntries !== entryCount || entryCount > 2000 || directoryOffset + directorySize > bytes.length) {
    parseFailure()
  }
  const entries = new Map()
  const decoder = new TextDecoder()
  let offset = directoryOffset
  for (let index = 0; index < entryCount; index += 1) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) parseFailure()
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
    if (nameEnd + extraLength + commentLength > bytes.length || (flags & 1) || compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
      parseFailure()
    }
    const name = decoder.decode(bytes.subarray(nameStart, nameEnd))
    entries.set(name, { flags, method, compressedSize, uncompressedSize, localOffset })
    offset = nameEnd + extraLength + commentLength
  }
  return { bytes, view, entries, expandedBytes: 0 }
}

function zipEntryBytes(zip, entry) {
  const { view, bytes } = zip
  const offset = entry.localOffset
  if (offset + 30 > bytes.length || view.getUint32(offset, true) !== 0x04034b50) parseFailure()
  const nameLength = view.getUint16(offset + 26, true)
  const extraLength = view.getUint16(offset + 28, true)
  const start = offset + 30 + nameLength + extraLength
  const end = start + entry.compressedSize
  if (end > bytes.length) parseFailure()
  return bytes.subarray(start, end)
}

async function streamZipEntry(zip, path, onChunk) {
  const entry = zip.entries.get(path)
  if (!entry) return { found: false, stopped: false }
  const remaining = MAX_DOCUMENT_EXPANDED_BYTES - zip.expandedBytes
  if (entry.uncompressedSize > remaining) throw new Error('document-expansion-too-large')
  if (entry.method !== 0 && entry.method !== 8) parseFailure()

  const compressed = zipEntryBytes(zip, entry)
  let expanded = 0
  let stopped = false
  const consume = async chunk => {
    expanded += chunk.byteLength
    if (expanded > remaining || expanded > entry.uncompressedSize) throw new Error('document-expansion-too-large')
    if (await onChunk(chunk) === false) {
      stopped = true
      return false
    }
    return true
  }

  try {
    if (entry.method === 0) {
      for (let offset = 0; offset < compressed.length; offset += 64 * 1024) {
        if (await consume(compressed.subarray(offset, Math.min(offset + 64 * 1024, compressed.length))) === false) break
      }
    } else {
      const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
      const reader = stream.getReader()
      try {
        while (true) {
          const { value, done } = await reader.read()
          if (done) break
          if (await consume(value) === false) {
            await reader.cancel().catch(() => {})
            break
          }
        }
      } finally {
        reader.releaseLock()
      }
    }
  } catch (error) {
    if (error?.message === 'document-expansion-too-large') throw error
    throw new Error('document-parse-failed')
  }

  zip.expandedBytes += expanded
  if (!stopped && expanded !== entry.uncompressedSize) parseFailure()
  return { found: true, stopped }
}

async function readZipSmallText(zip, path, maxBytes = MAX_METADATA_XML_BYTES) {
  const entry = zip.entries.get(path)
  if (!entry) return null
  if (entry.uncompressedSize > maxBytes) parseFailure()
  const decoder = new TextDecoder()
  const parts = []
  const result = await streamZipEntry(zip, path, chunk => {
    parts.push(decoder.decode(chunk, { stream: true }))
    return true
  })
  if (!result.found) return null
  parts.push(decoder.decode())
  return parts.join('')
}

function decodeXml(value) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, entity) => {
    if (entity[0] !== '#') return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[entity.toLowerCase()] ?? match
    const hex = entity[1]?.toLowerCase() === 'x'
    const point = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10)
    try { return Number.isFinite(point) && point >= 0 && point <= 0x10ffff ? String.fromCodePoint(point) : '\ufffd' } catch { return '\ufffd' }
  })
}

function xmlAttributes(value) {
  const attributes = {}
  for (const match of value.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    attributes[match[1]] = decodeXml(match[2] ?? match[3] ?? '')
  }
  return attributes
}

function xmlTagEnd(source, start) {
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

class XmlEventParser {
  constructor(handlers) {
    this.handlers = handlers
    this.decoder = new TextDecoder()
    this.buffer = ''
    this.stopped = false
  }

  emitText(value, cdata = false) {
    if (!value || this.stopped) return
    if (this.handlers.onText?.(value, cdata) === false) this.stopped = true
  }

  feed(bytes, final = false) {
    if (this.stopped) return false
    this.buffer += this.decoder.decode(bytes, { stream: !final })
    if (final) this.buffer += this.decoder.decode()
    let offset = 0

    while (offset < this.buffer.length && !this.stopped) {
      if (this.buffer[offset] !== '<') {
        const next = this.buffer.indexOf('<', offset)
        if (next < 0) {
          if (final) {
            this.emitText(this.buffer.slice(offset))
            offset = this.buffer.length
          } else {
            let end = this.buffer.length
            const amp = this.buffer.lastIndexOf('&')
            if (amp >= offset && this.buffer.indexOf(';', amp) < 0 && this.buffer.length - amp <= 32) end = amp
            if (end > offset) this.emitText(this.buffer.slice(offset, end))
            offset = end
            break
          }
          continue
        }
        this.emitText(this.buffer.slice(offset, next))
        offset = next
        continue
      }

      const rest = this.buffer.slice(offset)
      if (rest.startsWith('<!--')) {
        const end = this.buffer.indexOf('-->', offset + 4)
        if (end < 0) break
        offset = end + 3
        continue
      }
      if (rest.startsWith('<![CDATA[')) {
        const end = this.buffer.indexOf(']]>', offset + 9)
        if (end < 0) break
        this.emitText(this.buffer.slice(offset + 9, end), true)
        offset = end + 3
        continue
      }
      const end = xmlTagEnd(this.buffer, offset + 1)
      if (end < 0) {
        if (this.buffer.length - offset > MAX_XML_TAG_BYTES) parseFailure()
        break
      }
      const raw = this.buffer.slice(offset + 1, end).trim()
      if (!raw.startsWith('!') && !raw.startsWith('?')) {
        const closing = raw.startsWith('/')
        const selfClosing = !closing && /\/\s*$/.test(raw)
        const nameMatch = raw.match(/^\/?\s*([\w:.-]+)/)
        if (nameMatch) {
          const name = nameMatch[1].split(':').pop().toLowerCase()
          if (closing) {
            if (this.handlers.onEnd?.(name) === false) this.stopped = true
          } else {
            const attrSource = raw.slice(nameMatch[0].length).replace(/\/\s*$/, '')
            if (this.handlers.onStart?.(name, xmlAttributes(attrSource)) === false) this.stopped = true
            if (selfClosing && this.handlers.onEnd?.(name) === false) this.stopped = true
          }
        }
      }
      offset = end + 1
    }

    this.buffer = this.buffer.slice(offset)
    if (this.buffer.length > MAX_XML_TAG_BYTES + 32) parseFailure()
    if (final && this.buffer.length) parseFailure()
    return !this.stopped
  }
}

function appendOrStop(output, value) {
  output.append(value)
  if (output.atLimit) {
    output.markTruncated()
    return false
  }
  return !output.truncated
}

function makeOfficeTextParser(output) {
  let textDepth = 0
  return new XmlEventParser({
    onStart(name) {
      if (name === 't') textDepth += 1
      else if (name === 'tab' && textDepth === 0) return appendOrStop(output, '\t')
      else if ((name === 'br' || name === 'cr') && textDepth === 0) return appendOrStop(output, '\n')
    },
    onEnd(name) {
      if (name === 't' && textDepth > 0) textDepth -= 1
      else if (name === 'p' && textDepth === 0) return appendOrStop(output, '\n')
    },
    onText(value, cdata) {
      if (textDepth > 0) return appendOrStop(output, cdata ? value : decodeXml(value))
    },
  })
}

async function extractDocx(zip) {
  const output = new LimitedText()
  const parser = makeOfficeTextParser(output)
  const result = await streamZipEntry(zip, 'word/document.xml', chunk => parser.feed(chunk))
  if (!result.found) parseFailure()
  parser.feed(new Uint8Array(), true)
  const extracted = output.result()
  if (!extracted.content) parseFailure()
  return extracted
}

async function extractPptx(zip) {
  const paths = [...zip.entries.keys()].filter(path => /^ppt\/slides\/slide\d+\.xml$/i.test(path))
    .sort((left, right) => Number(left.match(/slide(\d+)/i)[1]) - Number(right.match(/slide(\d+)/i)[1]))
  if (!paths.length) parseFailure()
  const output = new LimitedText()
  let emitted = false
  for (const path of paths) {
    if (output.atLimit) {
      output.markTruncated()
      break
    }
    const number = path.match(/slide(\d+)/i)[1]
    if (emitted && !appendOrStop(output, '\n\n')) break
    if (!appendOrStop(output, `Slide ${number}\n`)) break
    const parser = makeOfficeTextParser(output)
    const result = await streamZipEntry(zip, path, chunk => parser.feed(chunk))
    if (!result.found) continue
    parser.feed(new Uint8Array(), true)
    emitted = true
  }
  const extracted = output.result()
  if (!extracted.content) parseFailure()
  return extracted
}

function resolveZipTarget(target) {
  const parts = (target.startsWith('/') ? target.slice(1) : `xl/${target}`).split('/')
  const output = []
  for (const part of parts) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (!output.length) parseFailure()
      output.pop()
    }
    else output.push(part)
  }
  return output.join('/')
}

function columnNumber(reference, fallback) {
  const letters = reference?.match(/^([A-Z]+)/i)?.[1]?.toUpperCase()
  if (!letters) return fallback
  let output = 0
  for (const character of letters) output = output * 26 + character.charCodeAt(0) - 64
  return output > 0 && output <= 16384 ? output : fallback
}

async function extractWorksheet(zip, path, name, state) {
  const rows = []
  let row = null
  let cell = null
  let field = null
  let stopped = false
  let rowCount = 0
  const parser = new XmlEventParser({
    onStart(tag, attrs) {
      if (tag === 'row') {
        rowCount += 1
        if (rowCount > MAX_XLSX_ROWS) {
          state.truncated = true
          stopped = true
          return false
        }
        row = []
      }
      else if (tag === 'c') cell = { attrs, value: '', inline: '' }
      else if (cell && tag === 'v') field = 'value'
      else if (cell && tag === 't') field = 'inline'
    },
    onEnd(tag) {
      if (tag === 'v' || tag === 't') field = null
      else if (tag === 'c' && cell) {
        const fallback = row.length + 1
        const column = columnNumber(cell.attrs.r, fallback)
        const type = cell.attrs.t || ''
        let parsed = { column, type, value: cell.value }
        if (type === 'inlineStr') parsed = { column, type, value: cell.inline }
        if (type === 's') {
          const index = Number.parseInt(cell.value, 10)
          parsed = { column, type, sharedIndex: Number.isInteger(index) && index >= 0 ? index : null }
          if (parsed.sharedIndex !== null) state.sharedIndices.add(parsed.sharedIndex)
        }
        row.push(parsed)
        state.cellCount += 1
        cell = null
        if (state.cellCount >= MAX_XLSX_CELLS) {
          state.truncated = true
          stopped = true
          if (row?.length) rows.push(row)
          row = null
          return false
        }
      } else if (tag === 'row' && row) {
        if (row.length) rows.push(row)
        row = null
      }
    },
    onText(value, cdata) {
      if (!cell || !field || stopped) return
      const decoded = cdata ? value : decodeXml(value)
      const key = field === 'value' ? 'value' : 'inline'
      const budget = MAX_DOCUMENT_TEXT_BYTES - state.cellValueBytes
      const appended = appendBounded(cell[key], decoded, Math.max(0, budget))
      const priorBytes = new TextEncoder().encode(cell[key]).byteLength
      const addedBytes = new TextEncoder().encode(appended.value).byteLength - priorBytes
      cell[key] = appended.value
      state.cellValueBytes += addedBytes
      if (appended.truncated || state.cellValueBytes >= MAX_DOCUMENT_TEXT_BYTES) {
        state.truncated = true
        stopped = true
        return false
      }
    },
  })
  const result = await streamZipEntry(zip, path, chunk => parser.feed(chunk))
  if (!result.found) return null
  parser.feed(new Uint8Array(), true)
  return rows
}

async function extractSharedStrings(zip, indices) {
  if (!indices.size) return { values: new Map(), truncated: false }
  const path = 'xl/sharedStrings.xml'
  if (!zip.entries.has(path)) return { values: new Map(), truncated: false }
  const wantedMax = Math.max(...indices)
  if (wantedMax > MAX_XLSX_SHARED_STRING_INDEX) parseFailure()
  const values = new Map()
  let sharedIndex = -1
  let inText = false
  let current = ''
  let storedBytes = 0
  let stopped = false
  const parser = new XmlEventParser({
    onStart(tag) {
      if (tag === 'si') {
        sharedIndex += 1
        current = ''
      } else if (tag === 't' && sharedIndex >= 0) inText = true
    },
    onEnd(tag) {
      if (tag === 't') inText = false
      else if (tag === 'si' && indices.has(sharedIndex)) {
        values.set(sharedIndex, current)
        if (sharedIndex >= wantedMax) {
          stopped = true
          return false
        }
      }
    },
    onText(value, cdata) {
      if (!inText || !indices.has(sharedIndex)) return
      const decoded = cdata ? value : decodeXml(value)
      const budget = MAX_DOCUMENT_TEXT_BYTES - storedBytes
      const appended = appendBounded(current, decoded, Math.max(0, budget))
      const priorBytes = new TextEncoder().encode(current).byteLength
      const addedBytes = new TextEncoder().encode(appended.value).byteLength - priorBytes
      current = appended.value
      storedBytes += addedBytes
      if (appended.truncated || storedBytes >= MAX_DOCUMENT_TEXT_BYTES) {
        stopped = true
        return false
      }
    },
  })
  const result = await streamZipEntry(zip, path, chunk => parser.feed(chunk))
  if (result.found && !stopped) parser.feed(new Uint8Array(), true)
  return { values, truncated: stopped && storedBytes >= MAX_DOCUMENT_TEXT_BYTES }
}

async function extractXlsx(zip) {
  const workbookXml = await readZipSmallText(zip, 'xl/workbook.xml')
  const relationsXml = await readZipSmallText(zip, 'xl/_rels/workbook.xml.rels')
  const relationTargets = new Map()
  if (relationsXml) {
    for (const match of relationsXml.matchAll(/<Relationship\b([^>]*)\/?\s*>/gi)) {
      const attrs = xmlAttributes(match[1])
      if (attrs.Id && attrs.Target && attrs.TargetMode !== 'External') relationTargets.set(attrs.Id, resolveZipTarget(attrs.Target))
    }
  }
  const definitions = workbookXml
    ? [...workbookXml.matchAll(/<sheet\b([^>]*)\/?\s*>/gi)].map((match, index) => {
      const attrs = xmlAttributes(match[1])
      return { name: attrs.name || `Sheet ${index + 1}`, path: relationTargets.get(attrs['r:id']) }
    }).filter(sheet => sheet.path)
    : []
  const sheets = definitions.length ? definitions : [...zip.entries.keys()]
    .filter(path => /^xl\/worksheets\/sheet\d+\.xml$/i.test(path))
    .sort((left, right) => Number(left.match(/sheet(\d+)/i)[1]) - Number(right.match(/sheet(\d+)/i)[1]))
    .map((path, index) => ({ name: `Sheet ${index + 1}`, path }))
  if (!sheets.length) parseFailure()

  const state = { sharedIndices: new Set(), cellCount: 0, cellValueBytes: 0, truncated: false }
  const parsedSheets = []
  for (const sheet of sheets) {
    if (state.truncated) break
    const rows = await extractWorksheet(zip, sheet.path, sheet.name, state)
    if (rows?.length) parsedSheets.push({ name: sheet.name, rows })
  }
  const shared = await extractSharedStrings(zip, state.sharedIndices)
  const output = new LimitedText()
  let firstSheet = true
  for (const sheet of parsedSheets) {
    if (!firstSheet && !appendOrStop(output, '\n\n')) break
    if (!appendOrStop(output, `${sheet.name}\n`)) break
    firstSheet = false
    for (const row of sheet.rows) {
      if (output.atLimit) {
        output.markTruncated()
        break
      }
      if (!row.length) continue
      row.sort((left, right) => left.column - right.column)
      const first = Math.min(...row.map(cell => cell.column))
      const last = Math.max(...row.map(cell => cell.column))
      if (last - first > 16383) parseFailure()
      const values = Array(last - first + 1).fill('')
      for (const cell of row) {
        let value = cell.value ?? ''
        if (cell.type === 's' && cell.sharedIndex !== null) value = shared.values.get(cell.sharedIndex) ?? ''
        values[cell.column - first] = value
      }
      if (!appendOrStop(output, `${values.join('\t')}\n`)) break
    }
  }
  if (state.truncated || shared.truncated) output.markTruncated()
  const result = output.result()
  if (!result.content) parseFailure()
  return result
}

function hexToUnicode(hex) {
  let value = hex.replace(/\s/g, '').replace(/^feff/i, '')
  if (value.length % 2) value = `0${value}`
  const units = []
  for (let offset = 0; offset + 3 < value.length; offset += 4) units.push(Number.parseInt(value.slice(offset, offset + 4), 16))
  let result = ''
  for (let offset = 0; offset < units.length; offset += 0x2000) result += String.fromCharCode(...units.slice(offset, offset + 0x2000))
  return result
}

function parsePdfCMaps(sources) {
  const mappings = new Map()
  const maximum = 100000
  for (const source of sources) {
    for (const block of source.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
      for (const pair of block[1].matchAll(/<([\da-f]+)>\s*<([\da-f]+)>/gi)) {
        if (mappings.size >= maximum) return mappings
        mappings.set(pair[1].toUpperCase(), hexToUnicode(pair[2]))
      }
    }
    for (const block of source.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
      for (const range of block[1].matchAll(/<([\da-f]+)>\s*<([\da-f]+)>\s*(?:<([\da-f]+)>|\[([\s\S]*?)\])/gi)) {
        const startHex = range[1].toUpperCase()
        const endHex = range[2].toUpperCase()
        const start = Number.parseInt(startHex, 16)
        const end = Number.parseInt(endHex, 16)
        if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || end - start > 4096) continue
        if (range[4] !== undefined) {
          const values = [...range[4].matchAll(/<([\da-f]+)>/gi)]
          for (let offset = 0; offset <= end - start && offset < values.length; offset += 1) {
            if (mappings.size >= maximum) return mappings
            mappings.set((start + offset).toString(16).toUpperCase().padStart(startHex.length, '0'), hexToUnicode(values[offset][1]))
          }
        } else {
          const destination = Number.parseInt(range[3], 16)
          const destinationLength = range[3].length
          for (let offset = 0; offset <= end - start; offset += 1) {
            if (mappings.size >= maximum) return mappings
            const sourceCode = (start + offset).toString(16).toUpperCase().padStart(startHex.length, '0')
            const targetCode = (destination + offset).toString(16).padStart(destinationLength, '0')
            mappings.set(sourceCode, hexToUnicode(targetCode))
          }
        }
      }
    }
  }
  return mappings
}

function decodePdfBytes(value, mappings) {
  const bytes = new Uint8Array(value.length)
  for (let index = 0; index < value.length; index += 1) bytes[index] = value.charCodeAt(index) & 0xff
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    let text = ''
    for (let index = 2; index + 1 < bytes.length; index += 2) text += String.fromCharCode((bytes[index] << 8) | bytes[index + 1])
    return text
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2))
  const fallback = new TextDecoder('windows-1252')
  let output = ''
  for (let index = 0; index < bytes.length;) {
    let matchLength = 0
    for (let length = Math.min(4, bytes.length - index); length > 0; length -= 1) {
      let code = ''
      for (let offset = 0; offset < length; offset += 1) code += bytes[index + offset].toString(16).padStart(2, '0')
      const mapped = mappings.get(code.toUpperCase())
      if (mapped !== undefined) {
        output += mapped
        matchLength = length
        break
      }
    }
    if (matchLength) index += matchLength
    else {
      output += fallback.decode(bytes.subarray(index, index + 1))
      index += 1
    }
  }
  return output
}

function isPdfDelimiter(character) {
  return !character || /[\s()\[\]<>/%]/.test(character)
}

class PdfContentParser {
  constructor(mappings, output) {
    this.mappings = mappings
    this.output = output
    this.state = 'normal'
    this.word = ''
    this.literal = null
    this.hex = ''
    this.hexValue = ''
    this.hexNibble = ''
    this.operands = []
    this.operandBytes = 0
    this.inText = false
    this.stopped = false
  }

  addLiteral(character) {
    if (this.literal.value.length < MAX_PDF_TOKEN_BYTES) this.literal.value += character
    else this.literal.overflow = true
  }

  pushToken(token) {
    if (token.type === 'string') {
      const room = Math.max(0, MAX_PDF_OPERAND_BYTES - this.operandBytes)
      if (token.value.length > room) {
        token.value = token.value.slice(0, room)
        token.truncated = true
      }
      this.operandBytes += token.value.length
    }
    this.operands.push(token)
    if (this.operands.length > MAX_PDF_OPERANDS) {
      this.operands.splice(0, this.operands.length - MAX_PDF_OPERANDS)
      this.operandBytes = this.operands.reduce((sum, item) => sum + (item.type === 'string' ? item.value.length : 0), 0)
    }
  }

  appendPdf(value) {
    if (!value) return
    const decoded = decodePdfBytes(value, this.mappings)
    const previous = this.output.lastCharacter
    if (previous && !/\s/.test(previous) && !/^\s/.test(decoded)) this.output.append(' ')
    this.output.append(decoded)
    if (this.output.atLimit) {
      this.output.markTruncated()
      this.stopped = true
    }
  }

  clearOperands() {
    this.operands = []
    this.operandBytes = 0
  }

  finishWord() {
    const word = this.word
    this.word = ''
    this.state = 'normal'
    const token = { type: word.startsWith('/') ? 'name' : 'word', value: word.startsWith('/') ? word.slice(1) : word }
    if (token.type !== 'word' || /^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(token.value)) {
      this.pushToken(token)
      return
    }
    const operator = token.value
    if (operator === 'BT') {
      this.inText = true
      this.clearOperands()
      return
    }
    if (operator === 'ET') {
      this.inText = false
      this.output.append('\n')
      this.clearOperands()
      return
    }
    if (this.inText && operator === 'Tj') {
      const value = this.operands.at(-1)
      if (value?.type === 'string') this.appendPdf(value.value)
    } else if (this.inText && operator === 'TJ') {
      const arrayStart = this.operands.map(item => item.type).lastIndexOf('array-start')
      const array = arrayStart < 0 ? [] : this.operands.slice(arrayStart + 1).filter(item => item.type === 'string')
      for (const item of array) {
        this.output.append(decodePdfBytes(item.value, this.mappings))
        if (this.output.atLimit) {
          this.output.markTruncated()
          this.stopped = true
          break
        }
      }
    } else if (this.inText && (operator === "'" || operator === '"' || operator === 'T*' || operator === 'Td' || operator === 'TD')) {
      if (operator !== 'Td' && operator !== 'TD' || this.operands.some(item => item.type === 'word' && Number(item.value) !== 0)) this.output.append('\n')
      if (operator === "'" || operator === '"') {
        const value = [...this.operands].reverse().find(item => item.type === 'string')
        if (value) this.appendPdf(value.value)
      }
    }
    this.clearOperands()
  }

  feed(bytes, final = false) {
    if (this.stopped) return false
    const input = binaryString(bytes)
    let index = 0
    while (index < input.length && !this.stopped) {
      const character = input[index]
      if (this.state === 'comment') {
        const lineFeed = input.indexOf('\n', index)
        const carriageReturn = input.indexOf('\r', index)
        const lineEnd = lineFeed < 0 ? carriageReturn : carriageReturn < 0 ? lineFeed : Math.min(lineFeed, carriageReturn)
        if (lineEnd < 0) index = input.length
        else {
          index = lineEnd + 1
          this.state = 'normal'
        }
        continue
      }
      if (this.state === 'word') {
        if (isPdfDelimiter(character)) this.finishWord()
        else {
          if (this.word.length >= MAX_XML_TAG_BYTES) parseFailure()
          this.word += character
          index += 1
        }
        continue
      }
      if (this.state === 'literal') {
        const literal = this.literal
        index += 1
        if (literal.skipLineFeed) {
          literal.skipLineFeed = false
          if (character === '\n') continue
        }
        if (literal.octal) {
          if (/[0-7]/.test(character) && literal.octal.length < 3) {
            literal.octal += character
            if (literal.octal.length < 3) continue
            this.addLiteral(String.fromCharCode(Number.parseInt(literal.octal, 8) & 0xff))
            literal.octal = ''
            continue
          }
          this.addLiteral(String.fromCharCode(Number.parseInt(literal.octal, 8) & 0xff))
          literal.octal = ''
        }
        if (literal.escape) {
          literal.escape = false
          if (character === 'n') this.addLiteral('\n')
          else if (character === 'r') this.addLiteral('\r')
          else if (character === 't') this.addLiteral('\t')
          else if (character === 'b') this.addLiteral('\b')
          else if (character === 'f') this.addLiteral('\f')
          else if (character === '\r') literal.skipLineFeed = true
          else if (character === '\n') { /* line continuation */ }
          else if (/[0-7]/.test(character)) literal.octal = character
          else this.addLiteral(character)
        } else if (character === '\\') literal.escape = true
        else if (character === '(') {
          literal.depth += 1
          this.addLiteral(character)
        } else if (character === ')') {
          literal.depth -= 1
          if (literal.depth === 0) {
            this.pushToken({ type: 'string', value: literal.value, truncated: literal.overflow })
            this.literal = null
            this.state = 'normal'
          } else this.addLiteral(character)
        } else this.addLiteral(character)
        continue
      }
      if (this.state === 'hex') {
        index += 1
        if (character === '>') {
          if (this.hexNibble) this.hexValue += String.fromCharCode(Number.parseInt(this.hexNibble + '0', 16))
          this.pushToken({ type: 'string', value: this.hexValue })
          this.hex = ''
          this.hexValue = ''
          this.hexNibble = ''
          this.state = 'normal'
        } else if (!/\s/.test(character) && /[\da-f]/i.test(character)) {
        if (!this.hexNibble) this.hexNibble = character
        else {
          if (this.hexValue.length < MAX_PDF_TOKEN_BYTES) this.hexValue += String.fromCharCode(Number.parseInt(this.hexNibble + character, 16))
          else {
            this.output.markTruncated()
            this.stopped = true
          }
          this.hexNibble = ''
        }
        }
        continue
      }
      if (this.state === 'less-than') {
        if (character === '<') {
          this.pushToken({ type: 'dictionary' })
          this.state = 'normal'
          index += 1
        } else {
          this.state = 'hex'
        }
        continue
      }
      if (this.state === 'greater-than') {
        this.state = 'normal'
        if (character === '>') {
          this.pushToken({ type: 'dictionary-end' })
          index += 1
        }
        continue
      }
      if (/\s/.test(character) || character === '\0') {
        const nextToken = /[^\s\0]/.exec(input.slice(index))
        index += nextToken ? nextToken.index : input.length - index
        continue
      }
      if (character === '%') { this.state = 'comment'; index += 1; continue }
      if (character === '(') {
        this.literal = { depth: 1, value: '', escape: false, octal: '', skipLineFeed: false, overflow: false }
        this.state = 'literal'
        index += 1
        continue
      }
      if (character === '<') { this.state = 'less-than'; index += 1; continue }
      if (character === '>') { this.state = 'greater-than'; index += 1; continue }
      if (character === '[') { this.pushToken({ type: 'array-start' }); index += 1; continue }
      if (character === ']') { this.pushToken({ type: 'array-end' }); index += 1; continue }
      this.state = 'word'
      this.word = character
      index += 1
    }
    if (final && !this.stopped) {
      if (this.state === 'word') this.finishWord()
      else if (this.state === 'comment') this.state = 'normal'
      else if (this.state !== 'normal') parseFailure()
    }
    return !this.stopped
  }
}

function pdfStreamType(dictionary) {
  if (/\/(?:ASCII85Decode|LZWDecode|DCTDecode|JPXDecode|CCITTFaxDecode)\b/.test(dictionary)) return 'unsupported'
  if (/\/(?:FlateDecode|Fl)\b/.test(dictionary)) return 'deflate'
  if (!/\/Filter\b/.test(dictionary)) return 'stored'
  return 'unsupported'
}

function parsePdfStreams(bytes) {
  const source = binaryString(bytes)
  if (!source.startsWith('%PDF-')) parseFailure()
  const cmapObjectIds = new Set([...source.matchAll(/\/ToUnicode\s+(\d+)\s+\d+\s+R/g)].map(match => match[1]))
  const streams = []
  const objectPattern = /(\d+)\s+\d+\s+obj\b([\s\S]*?)endobj/g
  for (const match of source.matchAll(objectPattern)) {
    const object = match[2]
    const marker = /stream(?:\r\n|\r|\n)/.exec(object)
    if (!marker) continue
    const dataStart = marker.index + marker[0].length
    const dictionary = object.slice(0, marker.index)
    if (/\/Subtype\s*\/Image\b/.test(dictionary)) continue
    const lengthText = dictionary.match(/\/Length\s+(\d+)\b/)?.[1]
    const directLength = lengthText !== undefined
    let dataEnd = directLength ? dataStart + Number(lengthText) : object.indexOf('endstream', dataStart)
    if (dataEnd < dataStart || dataEnd > object.length) continue
    if (!directLength) {
      while (dataEnd > dataStart && (object[dataEnd - 1] === '\r' || object[dataEnd - 1] === '\n')) dataEnd -= 1
    }
    streams.push({ objectId: match[1], dictionary, raw: binaryBytes(object.slice(dataStart, dataEnd)), type: pdfStreamType(dictionary) })
  }
  return { streams, cmapObjectIds }
}

function binaryBytes(value) {
  const bytes = new Uint8Array(value.length)
  for (let index = 0; index < value.length; index += 1) bytes[index] = value.charCodeAt(index) & 0xff
  return bytes
}

async function streamPdfData(stream, onChunk, state) {
  if (stream.type === 'unsupported') return false
  let count = 0
  const consume = async chunk => {
    count += chunk.byteLength
    state.expandedBytes += chunk.byteLength
    if (state.expandedBytes > MAX_DOCUMENT_EXPANDED_BYTES) throw new Error('document-expansion-too-large')
    return await onChunk(chunk) !== false
  }
  try {
    if (stream.type === 'stored') {
      for (let offset = 0; offset < stream.raw.length; offset += 64 * 1024) {
        if (!await consume(stream.raw.subarray(offset, Math.min(offset + 64 * 1024, stream.raw.length)))) return true
      }
    } else {
      const reader = new Blob([stream.raw]).stream().pipeThrough(new DecompressionStream('deflate')).getReader()
      try {
        while (true) {
          const { value, done } = await reader.read()
          if (done) break
          if (!await consume(value)) {
            await reader.cancel().catch(() => {})
            return true
          }
        }
      } finally {
        reader.releaseLock()
      }
    }
  } catch (error) {
    if (error?.message === 'document-expansion-too-large') throw error
    throw new Error('document-parse-failed')
  }
  return count > 0
}

async function extractPdf(bytes) {
  const { streams, cmapObjectIds } = parsePdfStreams(bytes)
  const state = { expandedBytes: 0 }
  const cmapSources = []
  let cmapBytes = 0
  for (const stream of streams) {
    if (!cmapObjectIds.has(stream.objectId) || stream.type === 'unsupported') continue
    let source = ''
    let overLimit = false
    await streamPdfData(stream, chunk => {
      const value = binaryString(chunk)
      const addedBytes = chunk.byteLength
      if (cmapBytes + addedBytes > MAX_PDF_CMAP_BYTES) {
        overLimit = true
        return false
      }
      cmapBytes += addedBytes
      source += value
      return true
    }, state)
    if (!overLimit && /beginbf(?:char|range)/.test(source)) cmapSources.push(source)
  }
  const mappings = parsePdfCMaps(cmapSources)
  const output = new LimitedText()
  for (const stream of streams) {
    if (cmapObjectIds.has(stream.objectId) || stream.type === 'unsupported') continue
    const parser = new PdfContentParser(mappings, output)
    const stopped = await streamPdfData(stream, chunk => parser.feed(chunk), state)
    if (stopped && !output.truncated) parser.feed(new Uint8Array(), true)
    if (output.truncated) break
    if (parser.state !== 'normal' && parser.state !== 'comment') parseFailure()
  }
  const result = output.result()
  if (!result.content) parseFailure()
  return result
}

export async function parseDocumentContent(extension, bytes) {
  let result
  if (extension === 'pdf') result = await extractPdf(bytes)
  else {
    const zip = parseZipDirectory(bytes)
    if (extension === 'docx' || extension === 'docm') result = await extractDocx(zip)
    else if (extension === 'pptx' || extension === 'pptm') result = await extractPptx(zip)
    else if (extension === 'xlsx' || extension === 'xlsm') result = await extractXlsx(zip)
    else parseFailure()
  }
  return result
}
