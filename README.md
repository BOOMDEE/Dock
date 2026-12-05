# Dock — Public File Directory

Dock is a simple public, read-only directory for one configured S3-compatible storage bucket. The home page `/` lists the configured directory; `/r2` remains as a compatibility route. Its interface focuses on folders, filenames, search, pagination, and downloads without showing storage-provider details.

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

There is no browser password. All files inside the configured root prefix are publicly listable and downloadable, so do not point Dock at private material. Keep all access keys on the server and never use a `NEXT_PUBLIC_` prefix. Do not put real values in source files, `README.md`, `.env.example`, screenshots, or commits. `.gitignore` excludes local `.env*` files while allowing the empty `.env.example` template.

Dock does not enumerate buckets or expose its S3 credentials to the browser. Listing results are cached briefly at the edge; files are streamed through the download endpoint.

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

---

# Dock — 公开文件目录

Dock 是一个简单、公开、只读的 S3 兼容存储目录。主页 `/` 显示配置的文件夹；`/r2` 作为旧入口保留。界面专注于文件夹、文件名、搜索、分页和下载，不展示底层存储服务名称。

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

无需设置浏览器密码。配置根目录下的文件均可被公开列出和下载，因此不要将 Dock 指向私密资料。所有访问密钥必须保留在服务端，绝不能使用 `NEXT_PUBLIC_` 前缀。不要将真实配置写入源码、`README.md`、`.env.example`、截图或 Git 提交。`.gitignore` 会忽略本地 `.env*` 文件，但保留空值模板 `.env.example`。

Dock 不会列出存储桶，也不会把 S3 凭据发送到浏览器。目录结果会在边缘短暂缓存；文件由下载接口流式传输。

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
