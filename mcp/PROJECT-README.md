# Dock MCP — 500 MiB streamed document parsing

Five public repositories, five Cloudflare Workers: one client-facing MCP Worker and four private-by-binding format parsers.

## Repositories and Workers

| Role | Repository | Cloudflare Worker | Formats |
| --- | --- | --- | --- |
| Main MCP | [BOOMDEE/Dock](https://github.com/BOOMDEE/Dock) | `dock-mcp` | MCP tools, public-file retrieval, quota checks, parser routing |
| PDF parser | [dock-mcp-pdf-worker](https://github.com/BOOMDEE/dock-mcp-pdf-worker) | `dock-mcp-pdf-worker` | PDF |
| Word parser | [dock-mcp-word-worker](https://github.com/BOOMDEE/dock-mcp-word-worker) | `dock-mcp-word-worker` | DOCX, DOCM |
| PowerPoint parser | [dock-mcp-slides-worker](https://github.com/BOOMDEE/dock-mcp-slides-worker) | `dock-mcp-slides-worker` | PPTX, PPTM |
| Excel parser | [dock-mcp-sheets-worker](https://github.com/BOOMDEE/dock-mcp-sheets-worker) | `dock-mcp-sheets-worker` | XLSX, XLSM |

The four parser Workers have no public route (`workers_dev: false`); the main Worker invokes them only through Service Bindings. A parser-only rollout stages a parser script but does not update the main Worker. When deploying `main`, the workflow detects all existing format parsers in the account and binds them, including previously deployed parsers not selected in the current run. If detection fails, deployment stops instead of removing bindings.

## Fixed limits

- Original document input: 8 MiB maximum.
- Cumulative expanded parsing data: 500 MiB maximum.
- Returned text: 128 KiB maximum.
- `read_file_content`: 10 quota units. Existing per-IP and global quota rules remain unchanged.
- Existing Worker CPU configuration is not changed. No CPU override, queue, paid CPU tier, or additional paid service is introduced by the deployment workflow.

The PDF implementation scans the 8 MiB source to locate supported streams, then decompresses and tokenizes them incrementally. Office ZIP entries and XML are processed as streams. Local boundary tests cover exactly 500 MiB and reject over-limit test inputs. Cloudflare production CPU at a 500 MiB boundary has not yet been benchmarked; the deployment does not raise the existing CPU limit.

## Worker split does not multiply compute

A file is sent to one format-specific parser Worker; the four parser Workers do not run in parallel on arbitrary pieces of one compressed stream. A DEFLATE stream carries state across bytes and cannot be safely split at arbitrary offsets. Cloudflare Service Bindings do not add a request fee on the Standard model, but parent and child CPU is combined for the request, so this architecture does not bypass the configured CPU limit or provide a fivefold allowance. See [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [Service Bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/), and [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/).

## One-click deployment

Use **Actions → Deploy selected Dock MCP Workers → Run workflow** in the main repository. The workflow validates the chosen targets, runs the main unit and 500 MiB boundary tests, tests each selected public parser repository, deploys selected parser Workers first, and deploys the main Worker last with Service Bindings for all detected, already-deployed parsers. When `main` is selected, the workflow also updates the existing documentation Worker. The five checkboxes cover only the main and parser Workers, and the workflow fails if all five are off.

Configure repository secrets `CLOUDFLARE_WORKERS_API_TOKEN` and `CLOUDFLARE_WORKERS_ACCOUNT_ID`. The token needs permission to deploy Workers in the Dock Cloudflare account. Existing `CLOUDFLARE_DOCS_API_TOKEN` and `CLOUDFLARE_DOCS_ACCOUNT_ID` secrets are accepted as fallbacks.
