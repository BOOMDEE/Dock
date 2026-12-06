import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { getDisplayName } from '../utils/displayName'
import { fetchPublicUploadsPage, uniquePublicUploadItems, type PublicUploadItem } from '../utils/publicUploads'

type Item = PublicUploadItem
const readableSize = (bytes: number) => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KiB` : `${(bytes / 1024 / 1024).toFixed(bytes % (1024 * 1024) ? 1 : 0)} MiB`

export default function PublicUploads() {
  const [items, setItems] = useState<Item[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  const [initialized, setInitialized] = useState(false)
  const initialAttempted = useRef(false)
  const requestId = useRef(0)
  const loadingMoreRef = useRef(false)
  const cursors = useRef(new Set<string>())

  const loadPage = async (cursor: string | null, initial = false) => {
    if (cursor && cursors.current.has(cursor)) {
      setNextCursor(null)
      return
    }
    if (cursor) cursors.current.add(cursor)
    const id = ++requestId.current
    if (initial) setLoading(true)
    else {
      loadingMoreRef.current = true
      setLoadingMore(true)
    }
    try {
      const page = await fetchPublicUploadsPage(cursor)
      if (id !== requestId.current) return
      setItems(previous => initial ? uniquePublicUploadItems(page.items) : [...previous, ...uniquePublicUploadItems(page.items, previous)])
      setNextCursor(page.nextCursor && page.nextCursor !== cursor && !cursors.current.has(page.nextCursor) ? page.nextCursor : null)
      setError('')
      if (initial) setInitialized(true)
    } catch (cause) {
      if (id !== requestId.current) return
      if (cursor) cursors.current.delete(cursor)
      setError(cause instanceof Error ? cause.message : '暂时无法读取普通上传。')
    } finally {
      if (id === requestId.current) {
        if (initial) setLoading(false)
        else {
          loadingMoreRef.current = false
          setLoadingMore(false)
        }
      }
    }
  }

  const loadInitial = () => {
    if (initialAttempted.current || loading) return
    initialAttempted.current = true
    cursors.current.clear()
    setError('')
    void loadPage(null, true)
  }

  const loadMore = () => {
    if (!nextCursor || loadingMoreRef.current || loading) return
    void loadPage(nextCursor)
  }

  const retry = () => {
    if (initialized) loadMore()
    else {
      initialAttempted.current = false
      loadInitial()
    }
  }

  // An opening gets one automatic attempt. A failed attempt stays idle until the user retries explicitly.
  useEffect(() => {
    if (open && !initialAttempted.current) loadInitial()
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section className="mb-6 rounded-xl border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-900 sm:p-6" aria-labelledby="public-uploads-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 id="public-uploads-title" className="text-lg font-bold text-gray-900 dark:text-white">Dock 公开上传</h2><p className="mt-1 text-sm text-gray-500 dark:text-gray-400">普通上传完成后会出现在这里，EveryoneDrop 不会列出。</p></div>
        <button type="button" onClick={() => setOpen(value => !value)} className="rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium hover:bg-gray-50 dark:border-gray-600 dark:hover:bg-gray-800">{open ? '收起列表' : '查看公开上传'}</button>
      </div>
      {open && <div className="mt-4">
        {loading && <p className="text-sm text-gray-500">正在读取…</p>}
        {error && <div className="flex flex-wrap items-center gap-3"><p className="text-sm text-red-600" role="alert">{error}</p><button type="button" onClick={retry} className="rounded-md border border-gray-300 px-2 py-1 text-sm hover:bg-gray-50 dark:border-gray-600 dark:hover:bg-gray-800">重试</button></div>}
        {!loading && !error && !items.length && !nextCursor && <p className="text-sm text-gray-500">还没有普通上传。</p>}
        {!loading && items.length > 0 && <ul className="divide-y divide-gray-200 rounded-lg border border-gray-200 dark:divide-gray-700 dark:border-gray-700">{items.map(item => <li key={item.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-3"><div className="min-w-0"><p className="truncate text-sm font-medium text-gray-800 dark:text-gray-200">{getDisplayName(item.name)}</p><p className="text-xs text-gray-500">{readableSize(item.size)}{item.lastModified ? ` · ${new Date(item.lastModified).toLocaleString()}` : ''}</p></div><Link href={item.downloadPath} className="shrink-0 rounded-md border border-gray-300 px-3 py-1.5 text-sm hover:bg-gray-50 dark:border-gray-600 dark:hover:bg-gray-700">下载</Link></li>)}</ul>}
        {nextCursor && <button type="button" onClick={loadMore} disabled={loadingMore} className="mt-3 rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium hover:bg-gray-50 disabled:cursor-wait disabled:opacity-60 dark:border-gray-600 dark:hover:bg-gray-800">{loadingMore ? '正在读取…' : '加载更多'}</button>}
      </div>}
    </section>
  )
}
