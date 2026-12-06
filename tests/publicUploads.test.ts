import assert from 'node:assert/strict'
import { fetchPublicUploadsPage, parsePublicUploadsPage, publicUploadsUrl, uniquePublicUploadItems, type PublicUploadItem } from '../src/utils/publicUploads'

const item = (key: string): PublicUploadItem => ({ key, name: key, size: 1, lastModified: null, downloadPath: `/download/${key}` })

const firstPage = Array.from({ length: 50 }, (_, index) => item(`uploads/${index}`))
const secondPage = [item('uploads/49'), item('uploads/50'), item('uploads/51')]
assert.equal(uniquePublicUploadItems(secondPage, firstPage).length, 2)
assert.deepEqual(uniquePublicUploadItems(secondPage, firstPage).map(value => value.key), ['uploads/50', 'uploads/51'])

assert.deepEqual(parsePublicUploadsPage({ items: [], nextCursor: null }), { items: [], nextCursor: null })
assert.deepEqual(parsePublicUploadsPage({ items: secondPage, nextCursor: '' }).nextCursor, null)
assert.deepEqual(parsePublicUploadsPage({ items: [item('same'), item('same')], nextCursor: 'retry-me' }).items.map(value => value.key), ['same'])

const cursor = 'a+/=?& 中文#%'
const url = publicUploadsUrl(cursor)
assert.equal(url, `/api/upload/list?cursor=${encodeURIComponent(cursor).replace(/%20/g, '+')}`)
assert.equal(new URL(url, 'https://dock.test').searchParams.get('cursor'), cursor)
assert.equal(publicUploadsUrl(null), '/api/upload/list')

// A failed page must be retryable by retaining the cursor and not mutating existing data.
const existing = firstPage.slice(0, 2)
const failedPageItems = uniquePublicUploadItems([], existing)
assert.deepEqual(failedPageItems, [])
assert.deepEqual(existing.map(value => value.key), ['uploads/0', 'uploads/1'])

// Exercise the actual fetch/HTTP-status path with a small in-memory pager. This
// mirrors the component's guards without adding a React test dependency.
;(async () => {
type Flow = { items: PublicUploadItem[]; cursor: string | null; loading: boolean; error: string }
const flow: Flow = { items: [], cursor: null, loading: false, error: '' }
let fetchCalls: string[] = []
let responses: Array<{ ok: boolean; body: unknown }> = [
  { ok: true, body: { items: [item('page-1')], nextCursor: 'a+/=?& 中文#%' } },
  { ok: true, body: { items: [item('page-2')], nextCursor: 'page-3' } },
  { ok: true, body: { items: [], nextCursor: null } }
]
const fakeFetch = async (url: RequestInfo | URL): Promise<Response> => {
  fetchCalls.push(String(url))
  const response = responses.shift()
  if (!response) throw new Error('unexpected fetch')
  return { ok: response.ok, json: async () => response.body } as Response
}

const load = async (cursor: string | null, append: boolean, fetcher = fakeFetch) => {
  if (flow.loading) return
  flow.loading = true
  flow.error = ''
  try {
    const page = await fetchPublicUploadsPage(cursor, fetcher)
    flow.items = append ? [...flow.items, ...uniquePublicUploadItems(page.items, flow.items)] : uniquePublicUploadItems(page.items)
    flow.cursor = page.nextCursor
  } catch (cause) {
    flow.error = cause instanceof Error ? cause.message : 'unknown error'
  } finally {
    flow.loading = false
  }
}

await load(null, false)
await load(flow.cursor, true)
await load(flow.cursor, true)
assert.deepEqual(flow.items.map(value => value.key), ['page-1', 'page-2'])
assert.equal(flow.cursor, null)
assert.deepEqual(fetchCalls, ['/api/upload/list', `/api/upload/list?cursor=${encodeURIComponent('a+/=?& 中文#%').replace(/%20/g, '+')}`, '/api/upload/list?cursor=page-3'])

// A failed page keeps prior data and cursor, then succeeds when explicitly retried.
responses = [
  { ok: false, body: { message: 'offline' } },
  { ok: true, body: { items: [item('page-3')], nextCursor: null } }
]
flow.cursor = 'retry-cursor'
await load(flow.cursor, true)
assert.deepEqual(flow.items.map(value => value.key), ['page-1', 'page-2'])
assert.equal(flow.cursor, 'retry-cursor')
assert.match(flow.error, /暂时无法读取/)
await load(flow.cursor, true)
assert.deepEqual(flow.items.map(value => value.key), ['page-1', 'page-2', 'page-3'])
assert.equal(flow.cursor, null)

// Concurrent load-more calls are coalesced; the second call cannot mutate state.
let resolveConcurrent: ((response: Response) => void) | undefined
const concurrentFetch = (url: RequestInfo | URL) => {
  fetchCalls.push(String(url))
  return new Promise<Response>(resolve => { resolveConcurrent = resolve })
}
flow.cursor = 'concurrent'
const first = load(flow.cursor, true, concurrentFetch)
const second = load(flow.cursor, true, concurrentFetch)
assert.equal(flow.loading, true)
resolveConcurrent!({ ok: true, json: async () => ({ items: [item('page-4')], nextCursor: null }) } as Response)
await Promise.all([first, second])
assert.deepEqual(flow.items.map(value => value.key), ['page-1', 'page-2', 'page-3', 'page-4'])
assert.equal(flow.loading, false)

console.log('public uploads pagination tests passed')
})().catch(error => {
  console.error(error)
  process.exitCode = 1
})
