# Dock MCP

Dock 公共文件的只读 MCP 接口。

- Endpoint：`https://dock.boomdee.dpdns.org/mcp`
- 文档：`https://docs.mcp.dock.boomdee.dpdns.org/`
- Transport：无状态 Streamable HTTP over `POST`
- 主 Worker：`worker.mjs`
- 文档 Worker：`docs-worker.mjs`

## 工具

- `browse_directory(prefix?, cursor?)` — 浏览公开目录，每页最多 100 项。
- `search_files(query, limit?)` — 搜索公开文件，最多返回 50 条。
- `get_file_info(path)` — 读取公开文件元信息。
- `get_download_link(path)` — 返回 Dock 下载地址。
- `read_text_file(path)` — 读取允许的文本/源码文件，单文件最多 128 KiB。
- `read_file_content(path)` — 提取 PDF、现代 Office 文档（`.docx`/`.docm`、`.pptx`/`.pptm`、`.xlsx`/`.xlsm`）和允许的文本文件内容。PDF/Office 源文件最多 500 MiB；Office 选中 XML 的展开总量最多 500 MiB；返回正文最多 128 KiB。单次调用仍按 10 单位计入现有配额。

扫描 PDF、加密 PDF 或某些不兼容的 PDF filter/font encoding 可能无法提取正文；ZIP64、加密 ZIP，以及旧式 `.doc`/`.ppt`/`.xls` 不支持。

## 同一文件的五 Worker 协作

主 `dock-mcp` 与四个 parser Worker 组成一个按需池。对同一个 PDF，主 Worker 先通过 HEAD 读取大小和强 ETag，再用 PDF.js 的 HTTP Range 读取 PDF 结构；在页数允许时，将不同逻辑页范围并发分给五个 Worker。所有 Worker 从同一 Dock 文件读取各自需要的 Range，并在每次读取时携带 `If-Match`、核对 ETag 和 `Content-Range`。

现代 Office 文件按完整 XML ZIP entry 分组，不按任意压缩字节拆分。多个幻灯片或工作表可由多个 Worker 并行处理；DOCX 通常只有一个 `word/document.xml` DEFLATE entry，因此不能在 entry 内进一步分片。单页 PDF 或只有一个可解析 XML entry 的 Office 文件也会使用较少 Worker。

四个 parser 通过公开 `workers.dev` 的 `/shard` HTTP 路由接收短时 HMAC 签名请求；无有效签名不会解析文件。现有 CPU 设置和 MCP 配额维持原值；独立 Worker 调用仍各自受平台限制，实际 Cloudflare 用量按账户套餐和请求量计算。详见 [项目架构与测试边界](./PROJECT-README.md)。

## 可选远端解析节点（设计中）

对于超出 Worker 预算的场景，项目另行规划用户可自管的 Dock Remote Parser 节点；当前 Worker 路径仍是默认方案，远端处理必须由用户逐任务选择与确认。现有公开、免登录的只读 MCP 不会自动调用个人节点，Dock 尚未实现节点配对或远端任务 API。设计、安装骨架与阶段计划见 [Dock Remote Parser 文档](../docs/remote-parser/index.md)。

实验边界：本地五进程实验处理过 212,347,296 字节、200 页数学 PDF，但每个 shard 的输出仍是 `truncated=true`，不证明完整全文提取；同一组 500 MiB 稀疏 PDF 测试只读取约 3 MiB Range 数据，也不证明真实 500 MiB 文件完整支持。详见 [实验记录](../docs/remote-parser/experiments.md)。这些本地实验未推送或部署，不应视为 Cloudflare Worker 容量或生产结果。

## 配额

配额仍由 SQLite Durable Object 维护：每个来源 IP 每分钟 30 次、每日 500 单位；全站每日 10,000 单位。普通 RPC、目录浏览、元数据和下载链接各 1 单位；`read_text_file` 为 5 单位；`read_file_content` 和搜索各 10 单位。每日单位按 UTC 午夜重置；共享 NAT 的客户端共用 IP 配额；存储 IP 的 SHA-256 摘要。

## 本地测试

```sh
npm ci --prefix mcp
npm run test:mcp
npm run test:mcp:stress
```

`test:mcp` 覆盖同一多页 PDF 最多五 Worker 协作、签名请求、配额以及解析路径；`test:mcp:stress` 用真实 PDF.js 对稀疏 500 MiB 虚拟 PDF 测试 Range 读取和文字提取。四个 parser 仓库分别运行 `npm ci && npm test`。

## 部署

在 Dock 仓库进入 **Actions → Deploy selected Dock MCP Workers → Run workflow**。部署前会跑主 Worker、parser Worker 和 500 MiB Range 测试；所选 parser 先部署，主 MCP Worker 随后部署，文档 Worker仍按原流程更新。五个选择默认全开。

需要仓库 Secrets：`CLOUDFLARE_WORKERS_API_TOKEN` 与 `CLOUDFLARE_WORKERS_ACCOUNT_ID`，也接受原有的 `CLOUDFLARE_DOCS_*` 名称。Actions 为五个 Worker 设置相同的 `SHARD_HMAC_SECRET`，不会将该值保存到源码。

## 协议

支持 MCP protocol revisions `2025-03-26`、`2025-06-18`、`2025-11-25` 和 `2026-07-28`。接口返回 JSON 响应，不提供长连接 GET stream；检查 Host、浏览器 Origin 和请求体大小，并校验 2026-era 请求的 `MCP-Protocol-Version`、`Mcp-Method` 与 `Mcp-Name` 一致性。

## 参考

- [MCP Streamable HTTP specification](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http)
- [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- [Cloudflare Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)
- [Cloudflare Durable Objects and SQLite](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)
