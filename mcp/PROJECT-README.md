# Dock MCP — 同一大型文件的五 Worker 协作解析

Dock MCP 使用一个面向客户端的主 Worker 和四个可共享处理分片的 parser Worker。五个 Worker 组成按需池：同一次解析中的 PDF 页范围或独立 Office XML ZIP entry 可以并发分配给主 Worker 与四个 parser Worker。它们不是按文件拆任务，也不是只允许某一 Worker 解析某一种格式。

## 五个仓库与 Worker

| Worker | 仓库 | 在共享池中的能力 |
| --- | --- | --- |
| 主 MCP | [BOOMDEE/Dock](https://github.com/BOOMDEE/Dock) · `dock-mcp` | MCP 请求、配额、分片协调；也处理一个分片 |
| parser 1 | [dock-mcp-pdf-worker](https://github.com/BOOMDEE/dock-mcp-pdf-worker) · `dock-mcp-pdf-worker` | PDF 页范围与 Office XML entry 分片 |
| parser 2 | [dock-mcp-word-worker](https://github.com/BOOMDEE/dock-mcp-word-worker) · `dock-mcp-word-worker` | PDF 页范围与 Office XML entry 分片 |
| parser 3 | [dock-mcp-slides-worker](https://github.com/BOOMDEE/dock-mcp-slides-worker) · `dock-mcp-slides-worker` | PDF 页范围与 Office XML entry 分片 |
| parser 4 | [dock-mcp-sheets-worker](https://github.com/BOOMDEE/dock-mcp-sheets-worker) · `dock-mcp-sheets-worker` | PDF 页范围与 Office XML entry 分片 |

parser Worker 使用 `workers.dev` 的 `/shard` HTTP 路由。请求体由主 Worker 以 HMAC-SHA-256 签名，签名有效期 60 秒；所有 Worker 都从同一 Dock 源文件按 Range 读取，并检查强 ETag、`If-Match` 与 `Content-Range`，避免分片来自文件变更前后的混合版本。parser 路由虽可从公网访问，但没有有效签名不能启动解析。

## 文件大小、分片和边界

- PDF 与现代 Office 源文件：最多 500 MiB；返回正文：最多 128 KiB；`read_file_content` 配额成本仍为 10 单位。
- PDF.js 通过最多 8 MiB 的 Range 请求读取文件；在页数允许时，最多五个 Worker 各自打开同一 PDF，并处理不同逻辑页范围。单页或少页 PDF 会使用较少 Worker。
- Office 文档按完整 XML ZIP entry 分组。DEFLATE 压缩流有状态，不会按任意压缩字节位置切开。被选中的 XML 展开总量最多 500 MiB。
- DOCX 通常只有一个 `word/document.xml`；这个完整 entry 由一个 Worker 解析，不能拆成并行的压缩字节块。PPTX 的多张幻灯片、XLSX 的多张工作表等存在多个独立 XML entry 时才可分给多个 Worker。
- ZIP64 与加密 ZIP 不支持。扫描 PDF、加密 PDF、某些 PDF filter/font encoding 也可能无法提取文字。文本文件原有 128 KiB 读取上限不变。

本地使用 PDF.js 对一个稀疏的 500 MiB 虚拟 PDF 做了真实 Range 读取测试：从该源读取 3 MiB（3 个 Range，最大单次 1 MiB）并提取正文。主 Worker 的集成测试还检查同一个多页 PDF 被分给最多五个 Worker；这不是对每种真实 500 MiB PDF 内容或生产运行时 CPU 的性能保证。每次 Worker 调用仍遵守现有 CPU 限制；保持 CPU 设置和 MCP 配额原值不变。

## 配额与部署

Durable Object 配额保持原样：每 IP 每分钟 30 次、每 IP 每日 500 单位、全站每日 10,000 单位；文件内容解析仍为 10 单位。HTTP 分片是独立 Worker 调用，Cloudflare 用量与费用按账户套餐及实际请求/执行量计算。

GitHub Actions 的 **Deploy selected Dock MCP Workers** 会先运行主 MCP 测试、四个 parser 的边界测试和 500 MiB PDF Range 压测，再部署所选 parser Worker，最后部署主 Worker与文档 Worker。每个 Worker 的 `SHARD_HMAC_SECRET` 均由该次部署使用的 Cloudflare API token 派生并在部署时通过 Wrangler secret 注入；密钥不会写入仓库。默认选择五个解析 Worker，确保完整协作池已部署。

仓库 Secrets 需提供 `CLOUDFLARE_WORKERS_API_TOKEN` 与 `CLOUDFLARE_WORKERS_ACCOUNT_ID`；兼容现有 `CLOUDFLARE_DOCS_*` 名称。

参考：[Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/)、[Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)。
