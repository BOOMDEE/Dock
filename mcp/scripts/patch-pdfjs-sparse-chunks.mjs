import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const EXPECTED_PDFJS_VERSION = '5.4.394'
const MARKER = '// DOCK_SPARSE_CHUNKED_STREAM_V2'
const scriptDirectory = path.dirname(fileURLToPath(import.meta.url))
const packageRoot = path.resolve(scriptDirectory, '..')
const dependencyRoot = path.join(packageRoot, 'node_modules', 'pdfjs-dist')
const packageJson = JSON.parse(await readFile(path.join(dependencyRoot, 'package.json'), 'utf8'))
if (packageJson.version !== EXPECTED_PDFJS_VERSION) {
  throw new Error(`Unsupported pdfjs-dist version: ${packageJson.version}`)
}

const workerPath = path.join(dependencyRoot, 'build', 'pdf.worker.mjs')
let source = await readFile(workerPath, 'utf8')
if (source.includes('// DOCK_SPARSE_CHUNKED_STREAM_V1') && !source.includes(MARKER)) {
  throw new Error('Previous local PDF.js patch detected; reinstall dependencies before applying V2')
}
if (source.includes(MARKER)) {
  if (!source.includes('this._chunkData = new Map();')
      || !source.includes('end !== this.length')
      || !source.includes('const DOCK_RANGE_GROUP_BYTES = 1 * 1024 * 1024;')
      || !source.includes('const DOCK_MAX_CONCURRENT_RANGE_REQUESTS = 1;')
      || !source.includes('let isContiguous = true;')) {
    throw new Error('Sparse PDF.js V2 patch marker is present but implementation is incomplete')
  }
  console.log(`PDF.js ${EXPECTED_PDFJS_VERSION}: sparse chunk V2 patch already applied`)
  process.exit(0)
}

function replaceExactlyOnce(anchor, replacement, label) {
  const matches = source.split(anchor).length - 1
  if (matches !== 1) throw new Error(`PDF.js patch anchor mismatch (${label}): expected 1, found ${matches}`)
  source = source.replace(anchor, replacement)
}

replaceExactlyOnce(
  'class ChunkedStream extends Stream {\n  constructor(length, chunkSize, manager) {\n    super(new Uint8Array(length), 0, length, null);\n    this.chunkSize = chunkSize;',
  `class ChunkedStream extends Stream {\n  constructor(length, chunkSize, manager) {\n    super(new Uint8Array(0), 0, length, null);\n    ${MARKER}\n    this._chunkData = new Map();\n    this.chunkSize = chunkSize;`,
  'full-length ChunkedStream allocation',
)

replaceExactlyOnce(
  '  get isDataLoaded() {\n    return this.numChunksLoaded === this.numChunks;\n  }\n  onReceiveData(begin, chunk) {',
  `  get isDataLoaded() {\n    return this.numChunksLoaded === this.numChunks;\n  }\n  _storeBytes(begin, bytes) {\n    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);\n    const end = begin + data.byteLength;\n    if (begin < 0 || end > this.length) {\n      throw new Error("PDF byte range is outside the document.");\n    }\n    for (let position = begin; position < end;) {\n      const chunk = Math.floor(position / this.chunkSize);\n      const chunkBegin = chunk * this.chunkSize;\n      const chunkEnd = Math.min(chunkBegin + this.chunkSize, this.length);\n      const copyEnd = Math.min(end, chunkEnd);\n      const fullChunkWrite = begin <= chunkBegin && end >= chunkEnd;\n      const existing = this._chunkData.get(chunk);\n      const stored = fullChunkWrite\n        ? data.subarray(position - begin, copyEnd - begin)\n        : existing ? new Uint8Array(existing) : new Uint8Array(chunkEnd - chunkBegin);\n      if (!fullChunkWrite) {\n        stored.set(data.subarray(position - begin, copyEnd - begin), position - chunkBegin);\n      }\n      this._chunkData.set(chunk, stored);\n      if (fullChunkWrite) this._loadedChunks.add(chunk);\n      position = copyEnd;\n    }\n  }\n  _copyRange(begin, end) {\n    if (end <= begin) return new Uint8Array(0);\n    const firstChunk = Math.floor(begin / this.chunkSize);\n    const lastChunk = Math.floor((end - 1) / this.chunkSize);\n    if (firstChunk === lastChunk) {\n      const chunkBytes = this._chunkData.get(firstChunk);\n      const chunkBegin = firstChunk * this.chunkSize;\n      const localBegin = begin - chunkBegin;\n      const localEnd = end - chunkBegin;\n      if (!chunkBytes || localEnd > chunkBytes.byteLength) {\n        throw new MissingDataException(begin, end);\n      }\n      return chunkBytes.subarray(localBegin, localEnd);\n    }\n    let sharedBuffer;\n    let sharedOffset = 0;\n    let expectedByteOffset = 0;\n    let isContiguous = true;\n    let position = begin;\n    while (position < end) {\n      const chunk = Math.floor(position / this.chunkSize);\n      const chunkBegin = chunk * this.chunkSize;\n      const chunkBytes = this._chunkData.get(chunk);\n      const localBegin = position - chunkBegin;\n      if (!chunkBytes || localBegin >= chunkBytes.byteLength) {\n        throw new MissingDataException(position, position + 1);\n      }\n      const copyEnd = Math.min(end, chunkBegin + chunkBytes.byteLength);\n      if (copyEnd <= position) throw new MissingDataException(position, position + 1);\n      const sourceOffset = chunkBytes.byteOffset + localBegin;\n      if (sharedBuffer === undefined) {\n        sharedBuffer = chunkBytes.buffer;\n        sharedOffset = sourceOffset;\n        expectedByteOffset = sourceOffset;\n      }\n      if (chunkBytes.buffer !== sharedBuffer || sourceOffset !== expectedByteOffset) isContiguous = false;\n      expectedByteOffset = sourceOffset + copyEnd - position;\n      position = copyEnd;\n    }\n    if (isContiguous) return new Uint8Array(sharedBuffer, sharedOffset, end - begin);\n    const output = new Uint8Array(end - begin);\n    position = begin;\n    let outputOffset = 0;\n    while (position < end) {\n      const chunk = Math.floor(position / this.chunkSize);\n      const chunkBegin = chunk * this.chunkSize;\n      const chunkBytes = this._chunkData.get(chunk);\n      const localBegin = position - chunkBegin;\n      if (!chunkBytes || localBegin >= chunkBytes.byteLength) {\n        throw new MissingDataException(position, position + 1);\n      }\n      const copyEnd = Math.min(end, chunkBegin + chunkBytes.byteLength);\n      if (copyEnd <= position) throw new MissingDataException(position, position + 1);\n      const count = copyEnd - position;\n      output.set(chunkBytes.subarray(localBegin, localBegin + count), outputOffset);\n      position = copyEnd;\n      outputOffset += count;\n    }\n    return output;\n  }\n  getLoadedBytes() {\n    if (!this.isDataLoaded) {\n      throw new Error("Cannot materialize an incomplete PDF stream.");\n    }\n    return this._copyRange(this.start, this.end);\n  }\n  onReceiveData(begin, chunk) {`,
  'sparse zero-copy storage helpers',
)

replaceExactlyOnce(
  '    this.bytes.set(new Uint8Array(chunk), begin);\n    const beginChunk = Math.floor(begin / chunkSize);\n    const endChunk = Math.floor((end - 1) / chunkSize) + 1;\n    for (let curChunk = beginChunk; curChunk < endChunk; ++curChunk) {\n      this._loadedChunks.add(curChunk);\n    }',
  '    this._storeBytes(begin, chunk);\n    const beginChunk = Math.floor(begin / chunkSize);\n    const endChunk = Math.floor((end - 1) / chunkSize) + 1;\n    for (let curChunk = beginChunk; curChunk < endChunk; ++curChunk) {\n      this._loadedChunks.add(curChunk);\n    }',
  'range chunk storage',
)
replaceExactlyOnce(
  '    if (end % chunkSize !== 0 && end !== this.bytes.length) {',
  '    if (end % chunkSize !== 0 && end !== this.length) {',
  'final PDF range alignment',
)
replaceExactlyOnce(
  '    this.bytes.set(new Uint8Array(data), position);\n    position += data.byteLength;',
  '    this._storeBytes(position, data);\n    position += data.byteLength;',
  'progressive chunk storage',
)
replaceExactlyOnce(
  '    return this.bytes[this.pos++];\n  }\n  getBytes(length) {\n    const bytes = this.bytes;\n    const pos = this.pos;\n    const strEnd = this.end;\n    if (!length) {\n      if (strEnd > this.progressiveDataLength) {\n        this.ensureRange(pos, strEnd);\n      }\n      return bytes.subarray(pos, strEnd);\n    }\n    let end = pos + length;\n    if (end > strEnd) {\n      end = strEnd;\n    }\n    if (end > this.progressiveDataLength) {\n      this.ensureRange(pos, end);\n    }\n    this.pos = end;\n    return bytes.subarray(pos, end);\n  }\n  getByteRange(begin, end) {\n    if (begin < 0) {\n      begin = 0;\n    }\n    if (end > this.end) {\n      end = this.end;\n    }\n    if (end > this.progressiveDataLength) {\n      this.ensureRange(begin, end);\n    }\n    return this.bytes.subarray(begin, end);\n  }',
  `    const chunk = Math.floor(this.pos / this.chunkSize);\n    const chunkBytes = this._chunkData.get(chunk);\n    if (!chunkBytes) throw new MissingDataException(this.pos, this.pos + 1);\n    return chunkBytes[this.pos++ - chunk * this.chunkSize];\n  }\n  getBytes(length) {\n    const pos = this.pos;\n    const strEnd = this.end;\n    if (!length) {\n      if (strEnd > this.progressiveDataLength) this.ensureRange(pos, strEnd);\n      return this._copyRange(pos, strEnd);\n    }\n    const end = Math.min(pos + length, strEnd);\n    if (end > this.progressiveDataLength) this.ensureRange(pos, end);\n    this.pos = end;\n    return this._copyRange(pos, end);\n  }\n  getByteRange(begin, end) {\n    if (begin < 0) begin = 0;\n    if (end > this.end) end = this.end;\n    if (end > this.progressiveDataLength) this.ensureRange(begin, end);\n    return this._copyRange(begin, end);\n  }`,
  'sparse read methods',
)

replaceExactlyOnce(
  'class ChunkedStreamManager {\n  constructor(pdfNetworkStream, args) {',
  `const DOCK_RANGE_GROUP_BYTES = 1 * 1024 * 1024;\nconst DOCK_MAX_CONCURRENT_RANGE_REQUESTS = 1;\nclass ChunkedStreamManager {\n  constructor(pdfNetworkStream, args) {`,
  'bounded Range constants',
)
replaceExactlyOnce(
  '    this.aborted = false;\n    this._loadedStreamCapability = Promise.withResolvers();',
  '    this.aborted = false;\n    this._rangeRequestQueue = [];\n    this._activeRangeRequests = 0;\n    this._loadedStreamCapability = Promise.withResolvers();',
  'bounded Range scheduler state',
)
replaceExactlyOnce(
  '        this.sendRequest(begin, end).catch(capability.reject);',
  '        this._rangeRequestQueue.push({ begin, end, reject: capability.reject });',
  'Range request queueing',
)
replaceExactlyOnce(
  '      }\n    }\n    return capability.promise.catch(reason => {',
  '      }\n      this._dispatchRangeRequests();\n    }\n    return capability.promise.catch(reason => {',
  'Range request queue dispatch',
)
replaceExactlyOnce(
  '  getStream() {\n    return this.stream;\n  }',
  `  _dispatchRangeRequests() {\n    while (!this.aborted\n        && this._activeRangeRequests < DOCK_MAX_CONCURRENT_RANGE_REQUESTS\n        && this._rangeRequestQueue.length > 0) {\n      const request = this._rangeRequestQueue.shift();\n      this._activeRangeRequests++;\n      this.sendRequest(request.begin, request.end)\n        .catch(request.reject)\n        .finally(() => {\n          this._activeRangeRequests--;\n          this._dispatchRangeRequests();\n        });\n    }\n  }\n  getStream() {\n    return this.stream;\n  }`,
  'bounded Range scheduler method',
)
replaceExactlyOnce(
  '  groupChunks(chunks) {\n    const groupedChunks = [];\n    let beginChunk = -1;',
  '  groupChunks(chunks) {\n    const groupedChunks = [];\n    const maxChunksPerGroup = Math.max(1, Math.floor(DOCK_RANGE_GROUP_BYTES / this.chunkSize));\n    let beginChunk = -1;',
  'bounded Range grouping size',
)
replaceExactlyOnce(
  '      if (prevChunk >= 0 && prevChunk + 1 !== chunk) {',
  '      if (prevChunk >= 0 && (prevChunk + 1 !== chunk || chunk - beginChunk >= maxChunksPerGroup)) {',
  'bounded contiguous Range grouping',
)
replaceExactlyOnce(
  '    this.aborted = true;\n    this.pdfNetworkStream?.cancelAllRequests(reason);',
  '    this.aborted = true;\n    this._rangeRequestQueue.length = 0;\n    this.pdfNetworkStream?.cancelAllRequests(reason);',
  'queued Range cancellation',
)

replaceExactlyOnce(
  '            length: stream.bytes.byteLength',
  '            length: stream.length',
  'DataLoaded reported file length',
)
replaceExactlyOnce(
  '    handler.on("GetData", function (data) {\n      return pdfManager.requestLoadedStream().then(stream => stream.bytes);\n    });',
  '    handler.on("GetData", function (data) {\n      return pdfManager.requestLoadedStream(true).then(stream => stream.getLoadedBytes());\n    });',
  'GetData sparse-safe materialization',
)
replaceExactlyOnce('          return stream.bytes;', '          return stream.getLoadedBytes();', 'Save original-byte return (XFA)')
replaceExactlyOnce('        return stream.bytes;', '        return stream.getLoadedBytes();', 'Save original-byte return (unchanged)')
replaceExactlyOnce('        originalData: stream.bytes,', '        originalData: stream.getLoadedBytes(),', 'Save incremental original data')

replaceExactlyOnce(
  '        const uint8array = stream.buffer ? new Uint8Array(stream.buffer.buffer, 0, stream.bufferLength) : new Uint8Array(stream.bytes.buffer, stream.start, stream.end - stream.start);',
  '        const uint8array = stream.buffer ? new Uint8Array(stream.buffer.buffer, 0, stream.bufferLength) : stream.getByteRange(stream.start, stream.end);',
  'ToUnicode stream byte access',
)

await writeFile(workerPath, source)
console.log(`Applied PDF.js ${EXPECTED_PDFJS_VERSION} sparse 1 MiB chunk V2 patch with 4 MiB Range groups and concurrency 1`)
