import Link from 'next/link'
import { useEffect, useState } from 'react'

type Item = { key: string; name: string; size: number; lastModified: string | null; downloadPath: string }
const readableSize = (bytes: number) => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KiB` : `${(bytes / 1024 / 1024).toFixed(bytes % (1024 * 1024) ? 1 : 0)} MiB`

export default function PublicUploads() {
  const [items, setItems] = useState<Item[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  const load = async () => {
    setLoading(true)
    try {
      const response = await fetch('/api/upload/list')
      if (!response.ok) throw new Error('暂时无法读取普通上传。')
      const data = await response.json()
      setItems(Array.isArray(data.items) ? data.items : [])
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '暂时无法读取普通上传。')
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => { if (open) void load() }, [open])
  return (
    <section className="mb-6 rounded-xl border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-900 sm:p-6" aria-labelledby="public-uploads-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 id="public-uploads-title" className="text-lg font-bold text-gray-900 dark:text-white">Dock 公开上传</h2><p className="mt-1 text-sm text-gray-500 dark:text-gray-400">普通上传完成后会出现在这里，EveryoneDrop 不会列出。</p></div>
        <button type="button" onClick={() => setOpen(value => !value)} className="rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium hover:bg-gray-50 dark:border-gray-600 dark:hover:bg-gray-800">{open ? '收起列表' : '查看公开上传'}</button>
      </div>
      {open && <div className="mt-4">{loading && <p className="text-sm text-gray-500">正在读取…</p>}{error && <p className="text-sm text-red-600" role="alert">{error}</p>}{!loading && !error && !items.length && <p className="text-sm text-gray-500">还没有普通上传。</p>}{!loading && !error && items.length > 0 && <ul className="divide-y divide-gray-200 rounded-lg border border-gray-200 dark:divide-gray-700 dark:border-gray-700">{items.map(item => <li key={item.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-3"><div className="min-w-0"><p className="truncate text-sm font-medium text-gray-800 dark:text-gray-200">{item.name}</p><p className="text-xs text-gray-500">{readableSize(item.size)}{item.lastModified ? ` · ${new Date(item.lastModified).toLocaleString()}` : ''}</p></div><Link href={item.downloadPath} className="shrink-0 rounded-md border border-gray-300 px-3 py-1.5 text-sm hover:bg-gray-50 dark:border-gray-600 dark:hover:bg-gray-700">下载</Link></li>)}</ul>}</div>}
    </section>
  )
}
