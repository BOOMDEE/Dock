import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faCopy, faUpload } from '@fortawesome/free-solid-svg-icons'
import { useMemo, useState } from 'react'

import { getDisplayName } from '../utils/displayName'

type Mode = 'regular' | 'everyonedrop'
type UploadResult = { size: number; expiresAt: number | null; downloadPath: string }
type PartUrl = { PartNumber: number; contentLength: number; url: string }
type InitiatedUpload = {
  key: string
  uploadId: string
  partSize: number
  expectedLength: number
  partCount: number
  sessionToken: string
}
type UploadPart = { PartNumber: number; ETag: string }
type RetryableError = Error & { retryAfterMs?: number; retryable?: boolean }

const limits: Record<Mode, number> = { regular: 10 * 1024 * 1024, everyonedrop: 2 * 1024 * 1024 * 1024 }
const MAX_RETRIES = 3
const MAX_PART_URLS = 4
// Four parts per request and spacing keep the 60 requests/minute WAF limit safe.
const PART_URL_INTERVAL_MS = 1100
const UPLOAD_TIMEOUT_MS = 30 * 60 * 1000
const PUT_TIMEOUT_MS = 5 * 60 * 1000
const readableSize = (bytes: number) => {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KiB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(bytes % (1024 * 1024) ? 1 : 0)} MiB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GiB`
}
const sleep = (ms: number) => new Promise(resolve => window.setTimeout(resolve, ms))
function retryAfterMs(response: Response | XMLHttpRequest): number | undefined {
  const value =
    response instanceof Response ? response.headers.get('Retry-After') : response.getResponseHeader('Retry-After')
  if (!value) return undefined
  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000
  const date = Date.parse(value)
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : undefined
}
const retryableStatus = (status: number) => status === 429 || status >= 500
const backoffMs = (attempt: number, retryAfter?: number) => retryAfter ?? Math.min(15_000, 1000 * 2 ** attempt)

function apiError(response: Response, fallback: string) {
  return response
    .json()
    .then(body => (typeof body?.error === 'string' ? body.error : fallback))
    .catch(() => fallback)
}

async function requestPartUrls(session: InitiatedUpload, partNumbers: number[]) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const response = await fetch('/api/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'part-urls',
          key: session.key,
          uploadId: session.uploadId,
          sessionToken: session.sessionToken,
          partNumbers,
        }),
      })
      if (!response.ok) {
        const error = new Error(await apiError(response, `无法取得上传地址（${response.status}）。`)) as RetryableError
        if (!retryableStatus(response.status) || attempt >= MAX_RETRIES) throw error
        error.retryable = true
        error.retryAfterMs = retryAfterMs(response)
        await sleep(backoffMs(attempt, error.retryAfterMs))
        continue
      }
      return (await response.json()) as { urls?: PartUrl[] }
    } catch (error) {
      if (!(error instanceof Error) || attempt >= MAX_RETRIES || (error as RetryableError).retryable) throw error
      await sleep(backoffMs(attempt))
    }
  }
}

function putPart(url: string, blob: Blob, onProgress: (loaded: number) => void) {
  return new Promise<string>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', url)
    xhr.timeout = PUT_TIMEOUT_MS
    xhr.upload.onprogress = event => {
      if (event.lengthComputable) onProgress(event.loaded)
    }
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        const error = new Error(`分片上传失败（${xhr.status}）`) as RetryableError
        if (retryableStatus(xhr.status)) {
          error.retryable = true
          error.retryAfterMs = retryAfterMs(xhr)
        }
        return reject(error)
      }
      const etag = xhr.getResponseHeader('ETag')
      if (!etag) return reject(new Error('存储服务未返回 ETag，请检查上传 CORS 配置。'))
      resolve(etag)
    }
    xhr.onerror = () => reject(Object.assign(new Error('网络错误，分片上传失败。'), { retryable: true }))
    xhr.ontimeout = () => reject(Object.assign(new Error('分片上传超时。'), { retryable: true }))
    xhr.onabort = () => reject(new Error('上传已取消。'))
    // Content-Length is signed by the server. Browsers forbid setting it manually;
    // sending the exact-size Blob makes the user agent generate the matching header.
    xhr.send(blob)
  })
}

export default function UploadPanel() {
  const [mode, setMode] = useState<Mode>('regular')
  const [file, setFile] = useState<File | null>(null)
  const [progress, setProgress] = useState(0)
  const [state, setState] = useState<'idle' | 'uploading' | 'done' | 'error'>('idle')
  const [message, setMessage] = useState('')
  const [result, setResult] = useState<UploadResult | null>(null)
  const [copied, setCopied] = useState(false)
  const limit = limits[mode]
  const progressLabel = useMemo(() => `${Math.round(progress)}%`, [progress])

  const chooseMode = (next: Mode) => {
    if (state === 'uploading') return
    setMode(next)
    setFile(null)
    setResult(null)
    setMessage('')
    setState('idle')
    setProgress(0)
  }

  const upload = async () => {
    if (!file) return setMessage('请先选择文件。')
    if (file.size < 1) return setMessage('不能上传空文件。')
    if (file.size > limit) return setMessage(`文件超过当前模式的大小上限（${readableSize(limit)}）。`)
    setState('uploading')
    setMessage('正在准备上传…')
    setResult(null)
    let initiated: InitiatedUpload | null = null
    let completeStarted = false
    try {
      const initiateResponse = await fetch('/api/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'initiate',
          mode,
          filename: file.name,
          contentType: file.type || 'application/octet-stream',
          expectedLength: file.size,
        }),
      })
      if (!initiateResponse.ok) throw new Error(await apiError(initiateResponse, '无法开始上传。'))
      initiated = (await initiateResponse.json()) as InitiatedUpload
      if (
        initiated.expectedLength !== file.size ||
        !initiated.sessionToken ||
        !Number.isInteger(initiated.partCount) ||
        initiated.partCount < 1
      ) {
        throw new Error('服务端返回的上传计划无效。')
      }
      const loaded = new Array(initiated.partCount).fill(0)
      const parts: UploadPart[] = []
      const startedAt = Date.now()
      let lastPartUrlAt = 0
      const ensureTime = () => {
        if (Date.now() - startedAt > UPLOAD_TIMEOUT_MS) throw new Error('上传时间过长，已停止。请稍后重试。')
      }
      for (let first = 1; first <= initiated.partCount; first += MAX_PART_URLS) {
        ensureTime()
        const partNumbers = Array.from(
          { length: Math.min(MAX_PART_URLS, initiated.partCount - first + 1) },
          (_, i) => first + i
        )
        const wait = PART_URL_INTERVAL_MS - (Date.now() - lastPartUrlAt)
        if (lastPartUrlAt && wait > 0) await sleep(wait)
        const urlBody = await requestPartUrls(initiated, partNumbers)
        lastPartUrlAt = Date.now()
        const urls = urlBody.urls ?? []
        if (
          urls.length !== partNumbers.length ||
          urls.some(
            part =>
              !partNumbers.includes(part.PartNumber) ||
              !part.url ||
              !Number.isSafeInteger(part.contentLength) ||
              part.contentLength < 1
          )
        )
          throw new Error('服务端返回的分片地址无效。')
        for (const partNumber of partNumbers) {
          ensureTime()
          let part = urls.find(value => value.PartNumber === partNumber) as PartUrl
          const start = (partNumber - 1) * initiated.partSize
          const blob = file.slice(start, start + part.contentLength)
          if (blob.size !== part.contentLength) throw new Error('文件大小与服务端分片计划不一致。')
          let etag = ''
          for (let attempt = 0; ; attempt += 1) {
            try {
              etag = await putPart(part.url, blob, value => {
                loaded[partNumber - 1] = value
                setProgress((loaded.reduce((sum, item) => sum + item, 0) / file.size) * 100)
                setMessage(`正在上传第 ${partNumber} / ${initiated?.partCount} 个分片…`)
              })
              break
            } catch (error) {
              const retryable = error as RetryableError
              if (attempt >= MAX_RETRIES || !retryable.retryable) throw error
              ensureTime()
              await sleep(backoffMs(attempt, retryable.retryAfterMs))
              // Re-sign the same bytes with the same uploadId after every failed PUT.
              const refreshed = await requestPartUrls(initiated, [partNumber])
              const next = refreshed.urls?.[0]
              if (!next || next.PartNumber !== partNumber || next.contentLength !== blob.size || !next.url)
                throw new Error('服务端返回的重试地址无效。')
              part = next
            }
          }
          parts.push({ PartNumber: partNumber, ETag: etag })
        }
      }
      setMessage('正在校验并生成分享链接…')
      // Completion is intentionally not retried: a lost response may mean the object is already complete.
      completeStarted = true
      const completeResponse = await fetch('/api/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'complete',
          key: initiated.key,
          uploadId: initiated.uploadId,
          sessionToken: initiated.sessionToken,
          parts,
        }),
      })
      if (!completeResponse.ok) throw new Error(await apiError(completeResponse, '服务端未能完成上传。'))
      const completed = (await completeResponse.json()) as UploadResult
      if (completed.size !== file.size || typeof completed.downloadPath !== 'string')
        throw new Error('服务端未返回有效的完成结果。')
      setProgress(100)
      setResult(completed)
      setState('done')
      setMessage(
        mode === 'everyonedrop'
          ? '上传完成。链接将在 24 小时后失效，物理删除会异步进行。'
          : '上传完成，可复制分享链接。'
      )
    } catch (error) {
      if (initiated?.sessionToken && !completeStarted) {
        try {
          await fetch('/api/upload', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'abort', sessionToken: initiated.sessionToken }),
            keepalive: true,
          })
        } catch {
          // The server-side lifecycle rule remains the fallback for unreachable abort requests.
        }
      }
      setState('error')
      setMessage(error instanceof Error ? error.message : '上传失败，请稍后重试。')
    }
  }

  const copyLink = async () => {
    if (!result) return
    await navigator.clipboard.writeText(`${window.location.origin}${result.downloadPath}`)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1800)
  }

  return (
    <section
      className="mb-6 rounded-xl border border-gray-200 bg-white p-4 shadow-sm sm:p-6 dark:border-gray-700 dark:bg-gray-900"
      aria-labelledby="upload-title"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 id="upload-title" className="text-lg font-bold text-gray-900 dark:text-white">
            上传到 Dock
          </h1>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">匿名上传，服务端会再次校验实际文件大小。</p>
        </div>
        <div className="flex rounded-lg bg-gray-100 p-1 text-sm dark:bg-gray-800" role="tablist" aria-label="上传模式">
          {(['regular', 'everyonedrop'] as Mode[]).map(value => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={mode === value}
              disabled={state === 'uploading'}
              onClick={() => chooseMode(value)}
              className={`rounded-md px-3 py-1.5 ${
                mode === value ? 'bg-white font-medium shadow dark:bg-gray-700 dark:text-white' : 'text-gray-500'
              }`}
            >
              {value === 'regular' ? '普通上传' : 'EveryoneDrop'}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">
        当前上限 {readableSize(limit)}。EveryoneDrop 链接完成后 24 小时失效，物理删除异步进行。
      </p>
      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
        <input
          type="file"
          disabled={state === 'uploading'}
          onChange={event => {
            setFile(event.target.files?.[0] ?? null)
            setMessage('')
            setState('idle')
            setResult(null)
            setProgress(0)
          }}
          className="block w-full rounded-lg border border-gray-300 p-2 text-sm dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200"
        />
        <button
          type="button"
          disabled={!file || state === 'uploading'}
          onClick={upload}
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <FontAwesomeIcon icon={faUpload} /> 上传
        </button>
      </div>
      {file && (
        <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">
          已选择：{getDisplayName(file.name)}（{readableSize(file.size)}）
        </p>
      )}
      {state === 'uploading' && (
        <div className="mt-4" aria-live="polite">
          <div className="mb-1 flex justify-between text-xs text-gray-500">
            <span>{message}</span>
            <span>{progressLabel}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
            <div className="h-full bg-blue-600 transition-all" style={{ width: `${progress}%` }} />
          </div>
        </div>
      )}
      {message && state !== 'uploading' && (
        <p
          className={`mt-3 text-sm ${state === 'error' ? 'text-red-600' : 'text-gray-600 dark:text-gray-300'}`}
          role={state === 'error' ? 'alert' : 'status'}
        >
          {message}
        </p>
      )}
      {result && (
        <div className="mt-4 flex flex-col gap-2 rounded-lg bg-gray-50 p-3 sm:flex-row sm:items-center sm:justify-between dark:bg-gray-800">
          <span className="truncate text-sm text-gray-700 dark:text-gray-200">
            分享链接已生成（{readableSize(result.size)}）
          </span>
          <button
            type="button"
            onClick={copyLink}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-md border border-gray-300 px-3 py-1.5 text-sm hover:bg-white dark:border-gray-600 dark:hover:bg-gray-700"
          >
            <FontAwesomeIcon icon={faCopy} />
            {copied ? '已复制' : '复制链接'}
          </button>
        </div>
      )}
    </section>
  )
}
