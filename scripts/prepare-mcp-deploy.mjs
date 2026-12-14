import { appendFile, readFile, writeFile } from 'node:fs/promises'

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

if (mainSelected) {
  const config = JSON.parse(await readFile(new URL('../mcp/wrangler.jsonc', import.meta.url), 'utf8'))
  config.services = parsers.map(worker => ({ binding: worker.binding, service: worker.script }))
  await writeFile(new URL('../mcp/wrangler.deploy.jsonc', import.meta.url), `${JSON.stringify(config, null, 2)}\n`)
  if (!parsers.length) console.warn('Main Worker selected without parser Workers: document extraction will be unavailable until bindings are deployed.')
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
