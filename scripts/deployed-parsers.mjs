// A main-only rollout must retain bindings to parsers already deployed in the account.
export async function findDeployedParsers(workers, { accountId, apiToken, fetchFn = fetch }) {
  if (!/^[a-f0-9]{32}$/i.test(accountId || '') || !apiToken) {
    throw new Error('Cloudflare account ID and API token are required to detect deployed parsers.')
  }
  const scriptNames = new Set()
  let page = 1
  let totalPages = 1
  do {
    const url = new URL(`https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/scripts`)
    url.searchParams.set('page', String(page))
    url.searchParams.set('per_page', '100')
    const response = await fetchFn(url, { headers: { Authorization: `Bearer ${apiToken}` } })
    if (!response.ok) throw new Error(`Cannot detect deployed parsers: Cloudflare API returned HTTP ${response.status}.`)
    const body = await response.json()
    if (!body.success || !Array.isArray(body.result)) throw new Error('Cannot detect deployed parsers: invalid Cloudflare API response.')
    for (const script of body.result) if (typeof script.id === 'string') scriptNames.add(script.id)
    totalPages = body.result_info?.total_pages ?? 1
    if (!Number.isInteger(totalPages) || totalPages < 0 || totalPages > 100) throw new Error('Invalid Cloudflare pagination.')
    page += 1
  } while (page <= totalPages)
  return workers.filter(worker => worker.kind === 'parser' && scriptNames.has(worker.script))
}
