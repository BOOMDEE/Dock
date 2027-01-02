# Dock — Public File Directory

Dock is a public file directory based on the interface of `onedrive-vercel-index`. It reads its configured directory from an S3-compatible bucket and supports anonymous uploads through a separate private bucket. The home page provides browsing, search, previews, downloads, and uploads.

## Run locally

Use Node.js 18 or newer and pnpm:

```bash
pnpm install
cp .env.example .env.local
# Fill in the server-only storage settings below.
pnpm dev
```

## Configure storage

For Cloudflare R2, use a token with **Object Read only** permission scoped to the single bucket Dock reads. For another S3-compatible provider, grant only the permissions needed to list and read objects in that bucket.

Set these variables in the deployment's **server-side** environment or in a local, ignored `.env.local` file:

| Variable | Required | Purpose |
| --- | --- | --- |
| `R2_ACCOUNT_ID` | Yes, unless `R2_ENDPOINT` is set | Cloudflare account ID used to build the default R2 endpoint. |
| `R2_ENDPOINT` | No | HTTPS S3 endpoint override. |
| `R2_ACCESS_KEY_ID` | Yes | Server-only S3-compatible access key ID. |
| `R2_SECRET_ACCESS_KEY` | Yes | Server-only S3-compatible secret access key. |
| `R2_BUCKET` | Yes | The single bucket Dock may read. |
| `R2_REGION` | No | Defaults to `auto`, as required by Cloudflare R2. |
| `R2_ROOT_PREFIX` | No | Optional path boundary, such as `shared/photos`; listing and downloads stay inside this prefix. |

Files inside the configured root prefix are public by default unless restricted by `access: owner` rules in `folder.yaml` (see [folder manifest guide](docs/folder-manifest.md)) or legacy `.password` files. Owner-only paths require a verified GitHub owner session (`DOCK_SESSION_SECRET`). Keep all access keys and session secrets on the server and never use a `NEXT_PUBLIC_` prefix. Do not put real values in source files, `README.md`, `.env.example`, screenshots, or commits. `.gitignore` excludes local `.env*` files while allowing the empty `.env.example` template.

Dock does not enumerate buckets or expose its S3 credentials to the browser. Listing results are cached briefly at the edge; files are streamed through the download endpoint.

## Anonymous uploads

Set `UPLOAD_R2_ACCESS_KEY_ID`, `UPLOAD_R2_SECRET_ACCESS_KEY` and a random `UPLOAD_SESSION_SECRET` as server-only secrets. The upload credential must have object read/write access **only** to the private upload bucket. `UPLOAD_R2_BUCKET` defaults to `dock-uploads`; `UPLOAD_R2_ACCOUNT_ID` can be omitted when it is the same as `R2_ACCOUNT_ID`. Never use the read-only directory credential for uploads. See [upload backend](docs/upload-backend.md) for the protocol and operational configuration.

Regular uploads are public and limited to 10 MiB per file. EveryoneDrop accepts up to 2 GiB per file; its share links expire 24 hours after upload completion. Configure the upload bucket lifecycle to expire `everyonedrop/` objects after one day and abort incomplete multipart uploads. Physical deletion is asynchronous and is not guaranteed at the exact link-expiration time. Anonymous uploads can incur storage and request charges; apply rate limiting and monitor usage.

## Development checks

```bash
pnpm lint
pnpm build
```

## References

- [Cloudflare R2 with AWS SDK for JavaScript v3](https://developers.cloudflare.com/r2/examples/aws/aws-sdk-js-v3/)
- [R2 S3 API compatibility](https://developers.cloudflare.com/r2/api/s3/api/)
- [R2 API tokens and permissions](https://developers.cloudflare.com/r2/api/tokens/)
- UI inspiration: [onedrive-vercel-index](https://github.com/spencerwooo/onedrive-vercel-index)

## License

Dock's modifications and new modules are licensed under the [Apache License, Version 2.0](LICENSE) (`Copyright 2026-2027 尹嘉骐`). Portions derived from [onedrive-vercel-index](https://github.com/spencerwooo/onedrive-vercel-index) remain under their original MIT License (`Copyright (c) 2021 Spencer Woo`); see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [NOTICE](NOTICE) for the full upstream notice and attribution.

---

# Dock — 公开文件目录

Dock 是基于 `onedrive-vercel-index` 界面的公开文件目录，从 S3 兼容存储桶读取文件，并使用独立私有桶处理匿名上传。主页支持浏览、搜索、预览、下载和上传。

## 本地运行

使用 Node.js 18 或更新版本，以及 pnpm：

```bash
pnpm install
cp .env.example .env.local
# 按下文填写仅供服务端使用的存储配置。
pnpm dev
```

## 配置存储

如果使用 Cloudflare R2，请使用仅有 **Object Read only** 权限、且仅限 Dock 所用单一存储桶的令牌。其他 S3 兼容服务也应只授予列举和读取该存储桶所需的权限。

将下列变量配置在部署平台的**服务端环境变量**中，或本地被 Git 忽略的 `.env.local` 文件中：

| 变量 | 必填 | 用途 |
| --- | --- | --- |
| `R2_ACCOUNT_ID` | 必填，除非设置了 `R2_ENDPOINT` | 用于拼接默认端点的 Cloudflare 账户 ID。 |
| `R2_ENDPOINT` | 否 | HTTPS S3 端点覆盖值。 |
| `R2_ACCESS_KEY_ID` | 是 | 仅供服务端使用的 S3 兼容访问密钥 ID。 |
| `R2_SECRET_ACCESS_KEY` | 是 | 仅供服务端使用的 S3 兼容访问密钥。 |
| `R2_BUCKET` | 是 | Dock 唯一允许读取的存储桶。 |
| `R2_REGION` | 否 | 默认值为 Cloudflare R2 所需的 `auto`。 |
| `R2_ROOT_PREFIX` | 否 | 可选的路径边界，例如 `shared/photos`；列表和下载均限制在此目录内。 |

配置根目录下的文件默认公开；如需保护指定目录或文件，可通过根目录 `folder.yaml` 的 `access: owner` 规则（见[文件夹映射说明](docs/folder-manifest.md)）或旧版 `.password` 限制为仅所有者（GitHub `BOOMDEE` 会话，需配置 `DOCK_SESSION_SECRET`）可访问。所有访问密钥与会话密钥必须保留在服务端，绝不能使用 `NEXT_PUBLIC_` 前缀。不要将真实配置写入源码、`README.md`、`.env.example`、截图或 Git 提交。`.gitignore` 会忽略本地 `.env*` 文件，但保留空值模板 `.env.example`。

Dock 不会列出存储桶，也不会把 S3 凭据发送到浏览器。目录结果会在边缘短暂缓存；文件由下载接口流式传输。

## 匿名上传

将 `UPLOAD_R2_ACCESS_KEY_ID`、`UPLOAD_R2_SECRET_ACCESS_KEY` 和随机生成的 `UPLOAD_SESSION_SECRET` 配置为仅服务端可用的密钥。上传凭据必须仅对**私有上传桶**拥有对象读写权限；`UPLOAD_R2_BUCKET` 默认为 `dock-uploads`，与读取桶使用同一账户时可省略 `UPLOAD_R2_ACCOUNT_ID`。不要将只读目录凭据用于上传。协议和运行配置见[上传后端说明](docs/upload-backend.md)。

普通上传公开，单文件上限为 10 MiB；EveryoneDrop 单文件上限为 2 GiB，分享链接在上传完成后 24 小时失效。应配置上传桶生命周期，使 `everyonedrop/` 对象在一天后到期，并清理未完成的分块上传。实际物理删除是异步的，不能保证恰好在链接失效时完成。匿名上传可能产生存储和请求费用，请设置限流并关注用量。

Dock 支持用根目录的 `folder.yaml` 将文件显示在虚拟文件夹中；配置格式见[文件夹映射说明](docs/folder-manifest.md)。

## 开发检查

```bash
pnpm lint
pnpm build
```

## 参考

- [Cloudflare R2 JavaScript SDK 指南](https://developers.cloudflare.com/r2/examples/aws/aws-sdk-js-v3/)
- [R2 S3 API 兼容性](https://developers.cloudflare.com/r2/api/s3/api/)
- [R2 API Token 与权限](https://developers.cloudflare.com/r2/api/tokens/)
- 界面参考：[onedrive-vercel-index](https://github.com/spencerwooo/onedrive-vercel-index)


## Dock MCP

Dock 另提供只读 MCP 接口：`https://dock.boomdee.dpdns.org/mcp`，支持 OAuth 2.1（授权页提供「在不使用OAuth的情况下继续」与「使用GitHub继续」）。配合 `folder.yaml` 的 `access: owner` 规则，可仅允许所有者（GitHub `BOOMDEE`）通过网页登录或 OAuth 授权后的 MCP 读取受保护目录。按 IP 限流和每日配额见[使用文档](https://docs.mcp.dock.boomdee.dpdns.org/)；Worker 源码与部署说明见 [`mcp/`](mcp/README.md)。

## Dock Remote Parser（远端节点设计中）

现有 Worker 仍是默认解析路径；可选自托管节点的计划、威胁模型、本地安装骨架和实验边界见[文档站源码](docs/remote-parser/index.md)，服务器安装仓库为 [`BOOMDEE/dock-remote-parser`](https://github.com/BOOMDEE/dock-remote-parser)。当前分支尚未将节点配对或私有任务 API 接入 Dock，公开只读 MCP 保持不变。公开 MCP 文档标注的 500 MiB 输入上限不是对真实大文件完整提取的保证；本地实验结果与截断情况见[实验记录](docs/remote-parser/experiments.md)。

## 许可证

Dock 的修改与新增模块采用 [Apache License, Version 2.0](LICENSE) 许可（`Copyright 2026-2027 尹嘉骐`）。衍生自 [onedrive-vercel-index](https://github.com/spencerwooo/onedrive-vercel-index) 的部分仍保留其原始 MIT License（`Copyright (c) 2021 Spencer Woo`），完整上游声明与署名见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 与 [NOTICE](NOTICE)。
