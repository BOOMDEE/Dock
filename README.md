# Dock

Dock is a Next.js file portal with its existing OneDrive browsing experience, refreshed with a Material 3 Expressive interface. It also includes an optional, password-protected browser for real Cloudflare R2 and other S3-compatible buckets.

Dock 是一个基于 Next.js 的文件门户，保留现有的 OneDrive 浏览功能，并采用 Material 3 Expressive 重新设计界面；此外还提供可选的 Cloudflare R2 / S3 兼容对象浏览器，默认要求密码且只读。

## Features

- Material 3 Expressive-inspired navigation, file lists, grids, search and responsive layouts.
- Browse Cloudflare R2 objects and folders, search the current folder, paginate large listings, and download files.
- R2 access is read-only: the browser has no upload, delete, or bucket-enumeration operation.
- R2 credentials stay on the server. The browser receives only the object listing and streamed downloads after a password-protected session is established.
- Eight locale files are provided under `public/locales/`.

## Run locally

Use a Node.js version supported by Next.js 13 and pnpm 8:

```bash
pnpm install
cp .env.example .env.local
pnpm dev
```

The existing OneDrive setup is configured separately in the project configuration and deployment environment. R2 is optional; `/r2` remains unavailable until its required server-side variables are set.

## Configure the R2 browser

1. Create or choose an R2 bucket. In Cloudflare, create an R2 API token with **Object Read only** permission and scope it to only the bucket Dock should show. Do not use an account-wide token when a bucket-scoped token is sufficient.
2. Add the variables below to the deployment's server-side environment settings, or to a local ignored `.env.local` file. The checked-in `.env.example` contains names only and must never contain real values.

| Variable               | Required                         | Purpose                                                                                                   |
| ---------------------- | -------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `R2_ACCOUNT_ID`        | Yes, unless `R2_ENDPOINT` is set | Cloudflare account ID used to construct the standard R2 endpoint.                                         |
| `R2_ACCESS_KEY_ID`     | Yes                              | R2 S3 API access key ID.                                                                                  |
| `R2_SECRET_ACCESS_KEY` | Yes                              | R2 S3 API secret access key.                                                                              |
| `R2_BUCKET`            | Yes                              | The single bucket to browse.                                                                              |
| `R2_BROWSER_PASSWORD`  | Yes                              | Password required to open the browser. Use a long, unique password.                                       |
| `R2_SESSION_SECRET`    | Recommended                      | Separate random secret used to sign sessions; defaults to the browser password when omitted.              |
| `R2_REGION`            | No                               | Defaults to `auto`, as required by the R2 S3 API.                                                         |
| `R2_ENDPOINT`          | No                               | Optional HTTPS S3 endpoint override; otherwise Dock uses `https://<account-id>.r2.cloudflarestorage.com`. |
| `R2_ROOT_PREFIX`       | No                               | Optional key prefix to confine browsing and downloads to a subfolder, for example `shared/photos`.        |

**Never** name any of these `NEXT_PUBLIC_*`: that prefix exposes values to client-side code. Do not paste credentials into source files, README examples, screenshots, or commits. `.gitignore` excludes `.env*` while allowing the empty `.env.example` template.

After configuring variables, redeploy or restart Dock. Open `/r2`, enter the browser password, then browse folders and download objects. The session cookie is HttpOnly, uses SameSite=Strict, is Secure in production, and expires after 12 hours. Listing and download APIs reject unauthenticated requests. `R2_ROOT_PREFIX` is an additional application-level scope; the Cloudflare token should still be bucket-scoped and read-only.

The password endpoint applies an in-memory IP-based throttle (six failed attempts per 15-minute window per running instance). Because serverless instances do not share memory, use a long password and add Cloudflare Access/WAF or an equivalent edge control when the bucket contains sensitive data or the deployment is broadly exposed.

## Development checks

```bash
pnpm lint
pnpm build
```

## Design and API references

- [Material 3 Expressive](https://m3.material.io/blog/building-with-m3-expressive)
- [Cloudflare R2 with AWS SDK for JavaScript v3](https://developers.cloudflare.com/r2/examples/aws/aws-sdk-js-v3/)
- [R2 S3 API compatibility](https://developers.cloudflare.com/r2/api/s3/api/)
- [R2 API tokens and permissions](https://developers.cloudflare.com/r2/api/tokens/)

---

# 简体中文

Dock 是 Next.js 文件门户，保留原有 OneDrive 浏览功能，并以 Material 3 Expressive 风格重做主要界面；`/r2` 还集成了真正的 Cloudflare R2 / S3 兼容对象浏览器，不使用示例数据。

## 本地运行

使用 Next.js 13 支持的 Node.js 版本与 pnpm 8：

```bash
pnpm install
cp .env.example .env.local
pnpm dev
```

OneDrive 原有配置仍按项目自身配置与部署环境设置。R2 功能是可选的：未设置必需环境变量时，`/r2` 不会显示任何存储桶内容。

## 配置 R2 浏览器

1. 在 Cloudflare 创建或选择一个 R2 存储桶，并创建权限为 **Object Read only**、且范围限制在该存储桶的 R2 API Token。不要使用不必要的账户级权限。
2. 将上方表格中的变量设置在部署平台的服务端环境变量中，或放入本地被忽略的 `.env.local`。
3. 设置 `R2_BROWSER_PASSWORD` 为长且唯一的密码；建议另行生成随机 `R2_SESSION_SECRET`。可通过 `R2_ROOT_PREFIX=shared/photos` 进一步限制可浏览和下载的对象路径。
4. 重启或重新部署 Dock，打开 `/r2` 输入密码。登录后可浏览文件夹、搜索当前文件夹、分页查看对象并下载；不提供上传、删除或列举存储桶功能。

所有 S3 凭据只在服务端使用，不带 `NEXT_PUBLIC_` 前缀，也不会发送到浏览器。不要把真实凭据写入源码、README、`.env.example` 或 Git 提交。登录会话由 HttpOnly Cookie 保护，生产环境启用 Secure，12 小时过期；未通过会话验证的列表和下载请求会被拒绝。

密码接口的失败次数限制保存在单个运行实例的内存中，不能跨无服务器实例共享。因此请使用强密码；如果存储桶包含敏感数据或站点对公众开放，另加 Cloudflare Access/WAF 等边缘访问控制。

## 检查

```bash
pnpm lint
pnpm build
```

官方参考：

- [Material 3 Expressive](https://m3.material.io/blog/building-with-m3-expressive)
- [Cloudflare R2 JavaScript SDK 指南](https://developers.cloudflare.com/r2/examples/aws/aws-sdk-js-v3/)
- [R2 S3 API 兼容性](https://developers.cloudflare.com/r2/api/s3/api/)
- [R2 API Token 权限](https://developers.cloudflare.com/r2/api/tokens/)
