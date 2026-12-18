# Dock MCP

Public, read-only MCP endpoint for the files already visible in Dock.

- Endpoint: `https://dock.boomdee.dpdns.org/mcp`
- Documentation: `https://docs.mcp.dock.boomdee.dpdns.org/`
- Authentication: none, by request
- Transport: stateless Streamable HTTP over `POST`
- MCP Worker: `worker.mjs`
- Documentation Worker: `docs-worker.mjs`

## Tools

- `browse_directory(prefix?, cursor?)` — browse one page (up to 100 entries) of a public directory.
- `search_files(query, limit?)` — search public files and return at most 50 results.
- `get_file_info(path)` — read public file metadata.
- `get_download_link(path)` — return a Dock URL for a public download.
- `read_text_file(path)` — read allowlisted text/source extensions up to 128 KiB.
- `read_file_content(path)` — extract text from allowlisted text files, PDFs, and modern Office documents (`.docx`/`.docm`, `.pptx`/`.pptm`, `.xlsx`/`.xlsm`). Source documents are limited to 8 MiB, expanded parsing data to 500 MiB, and returned text to 128 KiB. Scanned or encrypted PDFs and PDFs with unsupported filters/font encodings may not yield text; legacy `.doc`/`.ppt`/`.xls` files are not parsed.

No MCP tool writes, uploads, deletes, renames, or accesses the separate upload bucket. Paths are relative; traversal, `.password`, control characters, and backslashes are rejected. The Worker never accepts protected-route tokens or forwards caller headers to Dock. Directory visibility and file reads are delegated to Dock's existing public APIs, which continue to enforce protected-route visibility.

## Five-Worker architecture

The main `dock-mcp` Worker handles MCP requests, public-file retrieval, and existing quota checks. It routes document bytes through Service Bindings to four dedicated parser Workers: PDF, Word, PowerPoint, and Excel. Parser Workers have no public `workers.dev` route. This is a modular split, not a parallel compute pool: a single compressed stream is processed by one parser Worker, and Cloudflare combines parent and child CPU for the request. The existing CPU configuration and quotas are unchanged; see [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) and [Service Bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/). The 500 MiB boundary tests run locally; Cloudflare production CPU for a 500 MiB payload has not yet been benchmarked.

## Limits

Limits are enforced by one Cloudflare Durable Object with SQLite storage, not process memory:

- 30 MCP HTTP requests per minute per source IP.
- 500 daily units per source IP.
- 10,000 daily units across the service.
- Costs: normal RPCs, directory browse, metadata, and download link = 1 unit; `read_text_file` = 5 units; `read_file_content` and searches = 10 units.
- Daily units reset at 00:00 UTC. Requests behind the same NAT/share the same IP quota. IP addresses are hashed before storage.

The global daily cap protects the shared public service; it is not per-user billing. If it is reached, MCP requests resume after the next UTC day boundary. Search results are capped, but Dock's existing search API scans the public object index; apply the MCP quota and monitor usage.

## Tests

Run the MCP Worker unit tests with `npm run test:mcp`. Run `npm run test:mcp:stress` for streamed 500 MiB exact-limit and over-limit tests across PDF, DOCX, PPTX, and XLSX. The Actions deployment workflow runs both before deployment.

## Cloudflare deployment notes

`worker.mjs` exports `DockMcpQuotaDurableObject`. A new Durable Object class must be migrated before it is bound to a Worker. For a fresh installation:

1. Upload `worker.mjs` to script `dock-mcp` with a SQLite migration `{ "new_tag": "v1", "new_sqlite_classes": ["DockMcpQuotaDurableObject"] }` and no Durable Object binding.
2. Upload the same module again with binding `{ "type": "durable_object_namespace", "name": "MCP_QUOTA", "class_name": "DockMcpQuotaDurableObject" }` and no new migration.
3. Add the Worker route `dock.boomdee.dpdns.org/mcp*` to `dock-mcp`.
4. Upload `docs-worker.mjs` to `dock-mcp-docs`, then attach the custom domain `docs.mcp.dock.boomdee.dpdns.org`.

Do not attach the MCP route until the second deployment has the quota binding. The Worker fails closed with HTTP 503 if the quota service is unavailable.

For the five Worker rollout, use **Actions → Deploy selected Dock MCP Workers**. It validates the selected targets, tests the main parser and each selected parser repository, deploys selected parser Workers first, then detects all already-deployed parsers and binds them to the main Worker. Detection failure stops deployment instead of removing existing bindings. When `main` is selected, the workflow also updates the existing documentation Worker and preserves its custom domain. At least one of the five targets must be selected. The workflow expects `CLOUDFLARE_WORKERS_API_TOKEN` and `CLOUDFLARE_WORKERS_ACCOUNT_ID` repository secrets (it also accepts the existing `CLOUDFLARE_DOCS_*` names as fallbacks). No CPU override or new paid service is configured. See [Project architecture](./PROJECT-README.md).

## Protocol notes

The endpoint accepts supported protocol revisions `2025-03-26`, `2025-06-18`, `2025-11-25`, and `2026-07-28`. It returns JSON responses (no long-lived GET stream), validates host and browser Origin, restricts request bodies, and requires the `MCP-Protocol-Version`, `Mcp-Method`, and `Mcp-Name` consistency checks for 2026-era messages.

## References

- [MCP Streamable HTTP specification](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http)
- [MCP TypeScript SDK — HTTP serving](https://ts.sdk.modelcontextprotocol.io/v2/serving/http)
- [Cloudflare Workers custom domains and routes](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)
- [Cloudflare Durable Objects and SQLite](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)
- [Cloudflare Durable Object class migrations](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/)
