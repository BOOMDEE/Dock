import test from 'node:test'
import assert from 'node:assert/strict'
import { findDeployedParsers } from '../../scripts/deployed-parsers.mjs'

const workers = [
  { id: 'main', kind: 'main', script: 'dock-mcp' },
  { id: 'pdf', kind: 'parser', script: 'dock-mcp-pdf-worker' },
  { id: 'word', kind: 'parser', script: 'dock-mcp-word-worker' },
  { id: 'slides', kind: 'parser', script: 'dock-mcp-slides-worker' },
  { id: 'sheets', kind: 'parser', script: 'dock-mcp-sheets-worker' },
]
const accountId = '92cc45745a6fd7dbbb4b0ce8b216fc17'
const apiToken = 'test-only-token'

function reply(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

test('detects existing parser Workers independently of selected deploy targets', async () => {
  const fetchFn = async (url, options) => {
    assert.equal(url.origin, 'https://api.cloudflare.com')
    assert.equal(options.headers.Authorization, `Bearer ${apiToken}`)
    return reply({ success: true, result: workers.map(worker => ({ id: worker.script })) })
  }
  assert.deepEqual((await findDeployedParsers(workers, { accountId, apiToken, fetchFn })).map(w => w.id),
    ['pdf', 'word', 'slides', 'sheets'])
})

test('omits parsers not yet deployed and accepts a fresh account', async () => {
  const fetchFn = async () => reply({ success: true, result: [{ id: 'dock-mcp-word-worker' }, { id: 'unrelated' }] })
  assert.deepEqual((await findDeployedParsers(workers, { accountId, apiToken, fetchFn })).map(w => w.id), ['word'])
  assert.deepEqual(await findDeployedParsers(workers, { accountId, apiToken, fetchFn: async () => reply({ success: true, result: [] }) }), [])
})

test('reads all pages of scripts', async () => {
  const fetchFn = async url => reply({
    success: true,
    result: [{ id: url.searchParams.get('page') === '1' ? 'dock-mcp-pdf-worker' : 'dock-mcp-sheets-worker' }],
    result_info: { total_pages: 2 },
  })
  assert.deepEqual((await findDeployedParsers(workers, { accountId, apiToken, fetchFn })).map(w => w.id), ['pdf', 'sheets'])
})

test('fails closed if API access or the response is invalid', async () => {
  await assert.rejects(findDeployedParsers(workers, { accountId, apiToken, fetchFn: async () => reply({}, 403) }), /HTTP 403/)
  await assert.rejects(findDeployedParsers(workers, { accountId, apiToken, fetchFn: async () => reply({ success: false }) }), /invalid Cloudflare API response/)
  await assert.rejects(findDeployedParsers(workers, { accountId: 'invalid', apiToken }), /account ID and API token/)
})
