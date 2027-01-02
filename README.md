<div align="center">
  <img src="public/icons/256.png" alt="Dock" width="96" height="96" />
  <h1>Dock</h1>
  <p>A clean public file directory derived from the interface of <code>onedrive-vercel-index</code>, with optional anonymous uploads, virtual folders, owner-only access rules, and a read-only MCP endpoint.</p>
  <p>
    <a href="#english">English</a> ·
    <a href="#简体中文">简体中文</a> ·
    <a href="https://dock.boomdee.dpdns.org/">Live Site</a> ·
    <a href="https://docs.mcp.dock.boomdee.dpdns.org/">MCP Docs</a> ·
    <a href="mcp/README.md">MCP Worker</a>
  </p>
</div>

---

## English

Dock reads a configured directory from an S3-compatible object storage bucket (such as Cloudflare R2) and handles anonymous uploads through a separate private bucket. Out of the box, the web app provides browsing, search, previews, streaming downloads, and two upload modes without exposing storage credentials to the browser.

### What it includes

- **Directory browsing & previews** — List and grid layouts, search, breadcrumbs, previews, and streaming downloads via server API routes. Listing responses cache briefly at the edge (`s-maxage=15`, `stale-while-revalidate=45`); file extensions are hidden in the UI display label while URLs and download paths remain intact (`src/utils/displayName.ts`).
- **Virtual folders & access control (`folder.yaml`)** — Map root-level objects (or allowlisted `physicalPrefixes`) into nested virtual folders without moving underlying files, record authoritative `folderCreatedAt` timestamps, and mark sensitive paths as `access: owner` (`docs/folder-manifest.md`). Legacy `.password` files are also supported.
- **Anonymous uploads (optional)** — Backed by a separate private bucket with short-lived SigV4 multipart `PUT` URLs (`docs/upload-backend.md`):
  - **Regular upload**: public, up to **10 MiB** per file (`uploads/` prefix).
  - **EveryoneDrop**: up to **2 GiB** per file (`everyonedrop/` prefix), share link expires **24 hours** after upload completion.
- **Read-only MCP with OAuth 2.1 (optional)** — Connect MCP clients to `https://dock.boomdee.dpdns.org/mcp` with PKCE S256 and RFC 7591 dynamic client registration. The consent screen offers both public anonymous access and owner-verified GitHub access (`mcp/README.md`).

### Quick start (local)

Requires **Node.js 18+** and **pnpm**.

```bash
git clone https://github.com/BOOMDEE/Dock.git
cd Dock
pnpm install
cp .env.example .env.local
# Fill in the server-only variables below.
pnpm dev
```

For full notes in Chinese, see [docs/guide/quickstart.md](docs/guide/quickstart.md) and [docs/guide/configuration.md](docs/guide/configuration.md).

### Self-hosting & configuration

Deploy the Next.js app to a Node/serverless host such as Vercel, then set these **server-side** environment variables (never use a `NEXT_PUBLIC_` prefix). Do not commit real credentials, screenshots containing tokens, or `.env.local`.

#### 1. Directory storage (required)

Grant the token **list/read only** access scoped to the single bucket Dock reads (on Cloudflare R2, use **Object Read only**). Disable public bucket URLs when serving files through Dock so `folder.yaml` access rules cannot be bypassed.

| Variable | Required | Purpose |
| --- | --- | --- |
| `R2_ACCOUNT_ID` | Yes, unless `R2_ENDPOINT` is set | Cloudflare account ID used to build the default HTTPS endpoint. |
| `R2_ENDPOINT` | No | Custom HTTPS S3-compatible endpoint override. |
| `R2_ACCESS_KEY_ID` | Yes | Server-only read-only access key ID. |
| `R2_SECRET_ACCESS_KEY` | Yes | Server-only read-only secret access key. |
| `R2_BUCKET` | Yes | Single bucket Dock may read. |
| `R2_REGION` | No | Defaults to `auto`. |
| `R2_ROOT_PREFIX` | No | Optional path boundary (for example, `shared/photos`). Listing and downloads stay inside it. |

#### 2. Anonymous uploads (optional)

Use a **separate private bucket** and a dedicated read/write credential scoped only to that bucket. Never reuse the read-only directory credential for uploads.

| Variable | Required | Purpose |
| --- | --- | --- |
| `UPLOAD_R2_ACCOUNT_ID` | No | Omit if the upload bucket is in the same account as `R2_ACCOUNT_ID`. |
| `UPLOAD_R2_ENDPOINT` | No | HTTPS S3-compatible endpoint override for the upload bucket. |
| `UPLOAD_R2_ACCESS_KEY_ID` | Yes | Object read/write access key ID for the private upload bucket. |
| `UPLOAD_R2_SECRET_ACCESS_KEY` | Yes | Object read/write secret access key for the private upload bucket. |
| `UPLOAD_R2_BUCKET` | No | Defaults to `dock-uploads`. |
| `UPLOAD_R2_REGION` | No | Defaults to `auto`. |
| `UPLOAD_SESSION_SECRET` | Yes | Random high-entropy HMAC secret used to sign upload session tokens. |

Configure a bucket lifecycle rule to expire `everyonedrop/` objects after 1 day and abort incomplete multipart uploads. Physical deletion is asynchronous, while download authorization enforces the 24-hour expiration on every request. Because uploads are anonymous and internet-facing, apply platform/WAF rate limits and monitor storage usage.

#### 3. Owner session for `access: owner` paths (optional)

When protecting directories with `access: owner` in `folder.yaml`, set these variables on the web app (and share `DOCK_SESSION_SECRET` with the `dock-mcp` Worker):

| Variable | Required | Purpose |
| --- | --- | --- |
| `DOCK_SESSION_SECRET` | Yes for owner access | Shared HMAC-SHA256 secret (minimum 16 characters) for signing/verifying the `dock_owner_session` cookie. |
| `OWNER_GITHUB_ID` | Recommended for forks | Numeric GitHub user ID allowed to access `owner` paths (defaults to `102970970`). |
| `OWNER_GITHUB_LOGIN` | Recommended for forks | GitHub username allowed to access `owner` paths (defaults to `BOOMDEE`). |

### Dock MCP & OAuth authorization

Dock includes a stateless Streamable HTTP read-only MCP Worker (`mcp/worker.mjs`) exposing `browse_directory`, `search_files`, `get_file_info`, `get_download_link`, `read_text_file`, and `read_file_content` (see [mcp/README.md](mcp/README.md) and [docs.mcp.dock.boomdee.dpdns.org](https://docs.mcp.dock.boomdee.dpdns.org/) for quotas, protocol details, and format limits).

When a client connects, the OAuth 2.1 authorization page offers two explicit modes:

- **Continue with GitHub (`使用GitHub继续`)** — Verifies the owner identity to allow reading both public files and `folder.yaml` `access: owner` paths.
- **Continue without OAuth (`在不使用OAuth的情况下继续`)** — Grants read-only access to public directories only; protected paths stay hidden.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/oauth-consent-preview-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="assets/oauth-consent-preview.png" />
    <img src="assets/oauth-consent-preview.png" alt="Dock Files MCP OAuth authorization page preview" width="380" />
  </picture>
</p>

To deploy the MCP Workers from a fork, update `mcp/wrangler.jsonc` and `mcp/docs-wrangler.jsonc` for your own domain, bucket, and GitHub owner ID/login, create a GitHub OAuth App pointing to `/mcp/oauth/github/callback`, configure repository secrets/variables (`CLOUDFLARE_WORKERS_API_TOKEN`, `CLOUDFLARE_WORKERS_ACCOUNT_ID`, `DOCK_GH_OAUTH_CLIENT_ID` variable, `DOCK_GH_OAUTH_CLIENT_SECRET`, and `DOCK_SESSION_SECRET`), then run **Actions → Deploy selected Dock MCP Workers → Run workflow** ([`.github/workflows/deploy-mcp-workers.yml`](.github/workflows/deploy-mcp-workers.yml)).

### Development checks

```bash
pnpm lint
pnpm build
pnpm test:upload

# MCP Worker tests
npm ci --prefix mcp
npm run test:mcp
node --test mcp/tests/*.test.mjs
```

### Remote Parser (design in progress)

The Worker pool remains the default parsing path. Design notes, threat model, local setup skeleton, and experiment boundaries for an optional self-hosted parser node live in [docs/remote-parser/index.md](docs/remote-parser/index.md) and [`BOOMDEE/dock-remote-parser`](https://github.com/BOOMDEE/dock-remote-parser). Note that the 500 MiB input cap documented for public MCP is not a guarantee of complete extraction on large real-world files; see [docs/remote-parser/experiments.md](docs/remote-parser/experiments.md).

### References

- [Cloudflare R2 with AWS SDK for JavaScript v3](https://developers.cloudflare.com/r2/examples/aws/aws-sdk-js-v3/)
- [R2 S3 API compatibility](https://developers.cloudflare.com/r2/api/s3/api/)
- [R2 API tokens and permissions](https://developers.cloudflare.com/r2/api/tokens/)
- UI inspiration: [onedrive-vercel-index](https://github.com/spencerwooo/onedrive-vercel-index)

### License

Dock's modifications and new modules are licensed under the [Apache License, Version 2.0](LICENSE) (`Copyright 2026-2027 尹嘉骐`). Portions derived from [onedrive-vercel-index](https://github.com/spencerwooo/onedrive-vercel-index) remain under their original MIT License (`Copyright (c) 2021 Spencer Woo`); see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [NOTICE](NOTICE) for the full upstream notice and attribution.

---

## 简体中文

Dock 是基于 `onedrive-vercel-index` 界面的公开文件目录，从 S3 兼容存储桶读取目录内容，并使用独立的私有桶处理匿名上传。主页支持浏览、搜索、预览、流式下载与上传，不会把存储凭据暴露给浏览器。

### 核心能力

- **目录浏览与预览** — 支持列表/网格视图、搜索、面包屑导航、文件预览与服务端流式下载。目录列表在边缘短暂缓存（`s-maxage=15`、`stale-while-revalidate=45`）；界面仅隐藏显示名中的最终扩展名，不改动真实路径与下载地址（`src/utils/displayName.ts`）。
- **虚拟文件夹与访问控制（`folder.yaml`）** — 无需移动底层对象，即可通过根目录 `folder.yaml` 将文件（或 `physicalPrefixes` 白名单前缀）归类到虚拟文件夹、登记权威 `folderCreatedAt` 时间戳，并用 `access: owner` 保护敏感路径（见[文件夹映射说明](docs/folder-manifest.md)）。同时兼容旧版 `.password` 文件。
- **匿名上传（可选）** — 使用独立私有桶与短时 SigV4 分段上传 URL（协议详见[上传后端说明](docs/upload-backend.md)）：
  - **普通上传**：公开可用，单文件上限 **10 MiB**（`uploads/` 前缀）。
  - **EveryoneDrop**：单文件上限 **2 GiB**（`everyonedrop/` 前缀），分享链接在上传完成后 **24 小时**失效。
- **只读 MCP 与 OAuth 2.1（可选）** — 提供 `https://dock.boomdee.dpdns.org/mcp` 无状态只读接口，支持 PKCE S256 与 RFC 7591 动态客户端注册，授权页同时提供公开免登录与 GitHub 所有者验证两种方式（见 [`mcp/README.md`](mcp/README.md)）。

### 本地快速开始

前置条件：**Node.js 18+** 与 **pnpm**。

```bash
git clone https://github.com/BOOMDEE/Dock.git
cd Dock
pnpm install
cp .env.example .env.local
# 按下文填写仅限服务端使用的环境变量。
pnpm dev
```

更多中文指引见[快速开始](docs/guide/quickstart.md)和[环境变量说明](docs/guide/configuration.md)。

### 自托管部署与环境变量

可将 Next.js 应用部署至 Vercel 等支持服务端环境变量的平台。所有密钥均须配置在**服务端**或本地被 Git 忽略的 `.env.local` 中，绝不能使用 `NEXT_PUBLIC_` 前缀，也不要将真实凭据写入源码、`.env.example`、截图或提交记录。

#### 1. 目录读取存储（必填）

令牌应仅授予目标单一存储桶的读取与列举权限（Cloudflare R2 请使用 **Object Read only**）。若启用 `folder.yaml` 访问控制，请关闭存储桶的公开直链（如 `r2.dev`），确保所有文件均经过 Dock 鉴权路由提供。

| 变量 | 必填 | 用途 |
| --- | --- | --- |
| `R2_ACCOUNT_ID` | 必填，除非设置了 `R2_ENDPOINT` | 用于拼接 Cloudflare R2 默认 HTTPS 端点的账户 ID。 |
| `R2_ENDPOINT` | 否 | 其他 S3 兼容服务或自定义 HTTPS 端点。 |
| `R2_ACCESS_KEY_ID` | 是 | 仅供服务端使用的只读访问密钥 ID。 |
| `R2_SECRET_ACCESS_KEY` | 是 | 仅供服务端使用的只读访问密钥。 |
| `R2_BUCKET` | 是 | Dock 唯一允许读取的存储桶。 |
| `R2_REGION` | 否 | 默认值 `auto`。 |
| `R2_ROOT_PREFIX` | 否 | 可选路径边界（如 `shared/photos`）；列表与下载均限制在此前缀内。 |

#### 2. 匿名上传后端（可选）

使用独立的**私有上传桶**和仅限该桶的读写凭据，切勿复用目录读取的只读令牌。

| 变量 | 必填 | 用途 |
| --- | --- | --- |
| `UPLOAD_R2_ACCOUNT_ID` | 否 | 与 `R2_ACCOUNT_ID` 属同一账户时可省略。 |
| `UPLOAD_R2_ENDPOINT` | 否 | 上传桶的 HTTPS S3 兼容端点覆盖值。 |
| `UPLOAD_R2_ACCESS_KEY_ID` | 是 | 私有上传桶的对象读写密钥 ID。 |
| `UPLOAD_R2_SECRET_ACCESS_KEY` | 是 | 私有上传桶的对象读写密钥。 |
| `UPLOAD_R2_BUCKET` | 否 | 默认 `dock-uploads`。 |
| `UPLOAD_R2_REGION` | 否 | 默认 `auto`。 |
| `UPLOAD_SESSION_SECRET` | 是 | 用于签发上传会话令牌的高熵随机 HMAC 密钥。 |

建议为上传桶配置生命周期规则：使 `everyonedrop/` 对象在 1 天后过期，并自动清理未完成的分块上传。物理删除是异步的，下载接口会在每次请求时独立校验 24 小时有效期。匿名上传面向公网，请配合平台或 WAF 做好限流与用量监控。

#### 3. 所有者会话与私有路径（可选）

若使用 `folder.yaml` 的 `access: owner` 规则，请在 Web 端配置以下变量（`DOCK_SESSION_SECRET` 需与 `dock-mcp` Worker 保持一致）：

| 变量 | 必填 | 用途 |
| --- | --- | --- |
| `DOCK_SESSION_SECRET` | 启用私有路径时必填 | 用于签发和校验 `dock_owner_session` Cookie 的 HMAC-SHA256 密钥（至少 16 位）。 |
| `OWNER_GITHUB_ID` | Fork 部署建议覆盖 | 允许访问 `owner` 路径的 GitHub 数字 ID（默认 `102970970`）。 |
| `OWNER_GITHUB_LOGIN` | Fork 部署建议覆盖 | 允许访问 `owner` 路径的 GitHub 用户名（默认 `BOOMDEE`）。 |

### Dock MCP 与 OAuth 授权页

Dock 配套提供无状态 Streamable HTTP 只读 MCP Worker（`mcp/worker.mjs`），包含 `browse_directory`、`search_files`、`get_file_info`、`get_download_link`、`read_text_file`、`read_file_content` 六个工具；配额、协议版本与解析限制见 [`mcp/README.md`](mcp/README.md) 与[使用文档](https://docs.mcp.dock.boomdee.dpdns.org/)。

客户端发起连接时，授权页提供两个明确选项：

- **使用GitHub继续**：验证所有者身份后，可读取公开文件及受 `folder.yaml` 保护的 `access: owner` 目录。
- **在不使用OAuth的情况下继续**：仅浏览与检索公开目录，受保护目录会自动隐藏。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/oauth-consent-preview-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="assets/oauth-consent-preview.png" />
    <img src="assets/oauth-consent-preview.png" alt="Dock Files MCP OAuth 授权页预览" width="380" />
  </picture>
</p>

Fork 自托管 MCP 时，请先修改 `mcp/wrangler.jsonc` 和 `mcp/docs-wrangler.jsonc` 中的域名、R2 桶名及所有者 GitHub 信息，创建回调地址指向 `/mcp/oauth/github/callback` 的 GitHub OAuth App，在仓库中配置 `CLOUDFLARE_WORKERS_API_TOKEN`、`CLOUDFLARE_WORKERS_ACCOUNT_ID`、`DOCK_GH_OAUTH_CLIENT_ID`（Variable）、`DOCK_GH_OAUTH_CLIENT_SECRET` 和 `DOCK_SESSION_SECRET`，随后在 **Actions → Deploy selected Dock MCP Workers → Run workflow** 手动触发部署（[`.github/workflows/deploy-mcp-workers.yml`](.github/workflows/deploy-mcp-workers.yml)）。

文档站部署工作流（[`.github/workflows/docs-deploy.yml`](.github/workflows/docs-deploy.yml)）仅监听 `docs/**` 与工作流文件本身变更。

### 开发与测试检查

```bash
pnpm lint
pnpm build
pnpm test:upload

# MCP Worker 测试
npm ci --prefix mcp
npm run test:mcp
node --test mcp/tests/*.test.mjs
```

### Dock Remote Parser（远端节点设计中）

现有 Worker 池仍是默认解析路径；可选自托管节点的计划、威胁模型、本地安装骨架和实验边界见[文档站源码](docs/remote-parser/index.md)，服务器安装仓库为 [`BOOMDEE/dock-remote-parser`](https://github.com/BOOMDEE/dock-remote-parser)。当前分支尚未将节点配对或私有任务 API 接入 Dock，公开只读 MCP 保持不变。公开 MCP 文档标注的 500 MiB 输入上限不是对真实大文件完整提取的保证；本地实验结果与截断情况见[实验记录](docs/remote-parser/experiments.md)。

### 参考

- [Cloudflare R2 JavaScript SDK 指南](https://developers.cloudflare.com/r2/examples/aws/aws-sdk-js-v3/)
- [R2 S3 API 兼容性](https://developers.cloudflare.com/r2/api/s3/api/)
- [R2 API Token 与权限](https://developers.cloudflare.com/r2/api/tokens/)
- 界面参考：[onedrive-vercel-index](https://github.com/spencerwooo/onedrive-vercel-index)

### 许可证

Dock 的修改与新增模块采用 [Apache License, Version 2.0](LICENSE) 许可（`Copyright 2026-2027 尹嘉骐`）。衍生自 [onedrive-vercel-index](https://github.com/spencerwooo/onedrive-vercel-index) 的部分仍保留其原始 MIT License（`Copyright (c) 2021 Spencer Woo`），完整上游声明与署名见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 与 [NOTICE](NOTICE)。
