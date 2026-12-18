import { appendFile, readFile, writeFile } from 'node:fs/promises'
import { findDeployedParsers } from './deployed-parsers.mjs'

const manifest = JSON.parse(await readFile(new URL('../mcp/workers.json', import.meta.url), 'utf8'))
const known = new Map(manifest.workers.map(worker => [worker.id, worker]))
const explicitIds = process.env.WORKER_IDS
const selected = explicitIds !== undefined
  ? explicitIds.split(',').map(value => value.trim()).filter(Boolean).map(id => known.get(id))
  : manifest.workers.filter(worker => process.env[worker.input] === 'true')

if (selected.some(worker => !worker)) throw new Error('Unknown worker ID in WORKER_IDS.')
if (!selected.length) throw new Error('Select at least one Worker to deploy.')

const selectedIds = selected.map(worker => worker.id)
const parsers = selected.filter(worker => worker.kind === 'parser')
const mainSelected = selected.some(worker => worker.kind === 'main')
const parserMatrix = {
  include: parsers.map(worker => ({
    id: worker.id,
    repository: worker.repository,
    script: worker.script,
  })),
}

// WORKER_IDS is supplied only in the deploy job, after selected parsers finish deploying.
if (mainSelected && explicitIds !== undefined) {
  const deployed = await findDeployedParsers(manifest.workers, {
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
    apiToken: process.env.CLOUDFLARE_API_TOKEN,
  })
  const config = JSON.parse(await readFile(new URL('../mcp/wrangler.jsonc', import.meta.url), 'utf8'))
  config.services = deployed.map(worker => ({ binding: worker.binding, service: worker.script }))
  await writeFile(new URL('../mcp/wrangler.deploy.jsonc', import.meta.url), `${JSON.stringify(config, null, 2)}\n`)
  console.log(`Detected deployed parser bindings: ${deployed.map(worker => worker.id).join(', ') || '(none)'}`)
  if (!deployed.length) console.warn('No parser Workers are deployed: document extraction will be unavailable until a parser and main are deployed.')
}

const outputs = {
  selected: selectedIds.join(','),
  deploy_main: String(mainSelected),
  parser_count: String(parsers.length),
  parser_matrix: JSON.stringify(parserMatrix),
}
if (process.env.GITHUB_OUTPUT) {
  await appendFile(process.env.GITHUB_OUTPUT, Object.entries(outputs).map(([key, value]) => `${key}=${value}\n`).join(''))
}
console.log(JSON.stringify({ selected: selectedIds, deployMain: mainSelected, parserMatrix }, null, 2))
