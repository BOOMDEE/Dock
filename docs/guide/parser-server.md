# 个人解析服务器（预览项目）

Dock 有一个可选的自托管解析服务器项目，目标是在用户自己的机器上处理较大的 PDF，同时保留当前公开 Dock MCP 的独立性。

> **当前状态：独立服务器仓库与安装文档已公开；Dock 网站的个人服务器设置 UI 尚未发布。** 本页说明已选定的架构方向，不代表公开 Dock MCP 或网站已连接、已部署该功能。

## 为什么采用每位用户独立连接

公开 Dock MCP 是只读 Cloudflare Worker。若把某位用户的个人服务器接成它的共享后端，所有 MCP 调用方都可能使用那台机器的 CPU、内存和磁盘。因此个人解析服务器作为单独的本地 MCP endpoint，由用户自己的 MCP 客户端连接；公开 Dock MCP 保持原样，不代理个人服务器。

当前 Worker 路径仍适合无需额外安装的中等文件处理；PDF.js 5.4.394 的 Range 路径曾在一个真实 212,347,296-byte PDF 上遇到 Worker isolate 内存限制。扩展 Worker 数量或开启 Range 并不构成对任意大 PDF 成功的证明。

## 项目仓库与安装

- 服务器仓库：[BOOMDEE/dock-parser-server](https://github.com/BOOMDEE/dock-parser-server)
- 安装方式：Docker Compose；默认只将端口绑定到运行 Docker 的本机 `127.0.0.1`。
- 本地 MCP endpoint：`http://127.0.0.1:8788/mcp`
- 健康检查：`http://127.0.0.1:8788/healthz`
- 当前本地工具：`read_large_pdf(path)`，只读 Dock 公开 PDF；不含 OCR 或 Office 解析。

基础安装命令：

```sh
git clone https://github.com/BOOMDEE/dock-parser-server.git
cd dock-parser-server
cp .env.example .env
openssl rand -hex 32
# 将生成值填入 .env 的 PARSER_BEARER_TOKEN
docker compose up -d --build
curl http://127.0.0.1:8788/healthz
```

在运行于同一台机器的 MCP 客户端中添加本地 URL，并通过 `Authorization: Bearer <token>` header 传入 `.env` 的 token。不同客户端的配置格式不同；端点和鉴权语义一致即可。服务器与云端 MCP 是两个独立连接，调用本地 `read_large_pdf` 时使用相对 Dock 路径。

## 文件与凭据如何流动

本地服务器只接受相对路径，不接受工具参数提供的任意 URL。它从固定的 `DOCK_ORIGIN` 请求 Dock `/api/raw/`，先检查内容长度与强 ETag，再使用 `If-Match` 流式下载到容器临时目录，最后用 Poppler 提取文字并删除临时文件。它不需要 R2 密钥，也不会把文件传给公开 Dock MCP。

当前 MVP 只处理公开文件。受密码保护的文件、扫描件 OCR、Office 文档和跨用户共享不在当前能力内。若用户直接连接自己的服务器，文件会从 Dock 公开站点传输到用户自己配置的服务器；请先确认目标主机、资源和数据保留方式。

## 文件大小与验证状态

服务器默认把 `PARSER_MAX_SOURCE_BYTES` 设为 512 MiB，但它只是准入配置，不是“保证支持 512 MiB”的承诺。实际结果受 PDF 结构、Poppler 版本、主机 RAM/CPU、临时磁盘、并发和超时影响。已有一次本地 Poppler 检查从 212,347,296-byte 样本提取出前 128 KiB，并在约 0.6 秒后因输出上限提前结束；这不是 Docker/HTTP 全链路或整份文件解析测试。真实 500 MiB PDF 仍未验证，小型合成 PDF smoke test 也不能替代真实文件矩阵。

查看服务器仓库的[限制与验证状态](https://github.com/BOOMDEE/dock-parser-server/blob/main/docs/limits.md)、[安装说明](https://github.com/BOOMDEE/dock-parser-server/blob/main/docs/install.md)和[安全模型](https://github.com/BOOMDEE/dock-parser-server/blob/main/docs/security.md)。

## 当前未包含

- Dock 网站内的“连接/断开个人服务器”设置 UI
- 浏览器到 `localhost` 的解析调用或凭据管理
- 公开 Dock MCP 代理到个人服务器的功能
- 自动文件上传、写入、OCR、Office 文件、多用户账号与异步 Job 队列

这些功能需要单独设计、实现并通过安全和真实文件验证后再发布。
