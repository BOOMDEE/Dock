# Dock — S3 / R2 Browser

Dock is a password-protected, read-only browser for one configured S3-compatible bucket, including Cloudflare R2. The main interface is available at `/`; `/r2` remains as a compatibility route.

Dock lists folders and objects, searches the current folder, paginates large listings, and streams downloads through the server. It does not upload, delete, or enumerate buckets. S3 credentials never reach the browser.

## Run locally

Use Node.js 18 or newer and pnpm:

```bash
pnpm install
cp .env.example .env.local
# Fill in the server-only values described below.
pnpm dev
```

## Configure an S3-compatible bucket

For Cloudflare R2, create an API token with **Object Read only** permission and scope it to the single bucket Dock will use. For another S3-compatible provider, grant only the permissions needed to list and read objects in that bucket.

Set these variables in the deployment's **server-side** environment settings or in a local, ignored `.env.local` file:

| Variable | Required | Purpose |
| --- | --- | --- |
| `R2_ACCOUNT_ID` | Yes, unless `R2_ENDPOINT` is set | Cloudflare account ID used to build the default R2 endpoint. |
| `R2_ENDPOINT` | No | HTTPS S3 endpoint override; by default Dock uses `https://<account-id>.r2.cloudflarestorage.com`. |
| `R2_ACCESS_KEY_ID` | Yes | S3-compatible access key ID. |
| `R2_SECRET_ACCESS_KEY` | Yes | S3-compatible secret access key. |
| `R2_BUCKET` | Yes | The single bucket Dock may browse. |
| `R2_BROWSER_PASSWORD` | Yes | Long, unique password required to open the browser. |
| `R2_SESSION_SECRET` | Recommended | Separate random signing secret; defaults to the browser password when omitted. |
| `R2_REGION` | No | Defaults to `auto`, as required by Cloudflare R2. |
| `R2_ROOT_PREFIX` | No | Optional extra path restriction, such as `shared/photos`. |

Never use a `NEXT_PUBLIC_` prefix for credentials or passwords. Do not put real values in source files, `README.md`, `.env.example`, screenshots, or commits. `.gitignore` excludes local `.env*` files while allowing the empty `.env.example` template.

After setting the variables, restart or redeploy Dock, open `/`, and enter the browser password. The browser session uses an HttpOnly, SameSite=Strict cookie, is Secure in production, and expires after 12 hours. Listing and download APIs reject requests without a valid session. The `R2_ROOT_PREFIX` restriction is enforced by Dock as well as the bucket-scoped provider credential; use both where possible.

The password endpoint throttles failed attempts in memory (six per 15-minute window per running instance). Serverless instances do not share this memory, so use a strong password and consider Cloudflare Access, a WAF, or an equivalent edge control if the site or bucket contains sensitive data.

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

# Dock — S3 / R2 对象浏览器

Dock 是一个面向单个 S3 兼容存储桶（包括 Cloudflare R2）的只读文件浏览器，并通过密码保护。主页 `/` 就是对象浏览器；`/r2` 作为旧链接兼容入口保留。

Dock 可以浏览文件夹与对象、搜索当前文件夹、分页加载并下载文件。它不提供上传、删除或列举存储桶的功能；S3 凭据只在服务端使用，不会发送到浏览器。

## 本地运行

使用 Node.js 18 或更新版本，以及 pnpm：

```bash
pnpm install
cp .env.example .env.local
# 按下文填写仅供服务端使用的环境变量。
pnpm dev
```

## 配置 S3 兼容存储桶

Cloudflare R2 建议创建一个权限为 **Object Read only**、范围仅限 Dock 所用存储桶的 API Token。其他 S3 兼容服务也应只授予该存储桶所需的列举和读取权限。

将下列变量配置在部署平台的**服务端环境变量**中，或本地被 Git 忽略的 `.env.local` 文件中：

| 变量 | 必填 | 用途 |
| --- | --- | --- |
| `R2_ACCOUNT_ID` | 必填，除非设置了 `R2_ENDPOINT` | 用于拼接默认 R2 地址的 Cloudflare 账户 ID。 |
| `R2_ENDPOINT` | 否 | HTTPS S3 端点覆盖值；默认使用 `https://<account-id>.r2.cloudflarestorage.com`。 |
| `R2_ACCESS_KEY_ID` | 是 | S3 兼容访问密钥 ID。 |
| `R2_SECRET_ACCESS_KEY` | 是 | S3 兼容访问密钥。 |
| `R2_BUCKET` | 是 | Dock 可浏览的唯一存储桶。 |
| `R2_BROWSER_PASSWORD` | 是 | 打开浏览器所需的长且唯一的密码。 |
| `R2_SESSION_SECRET` | 建议设置 | 单独的随机会话签名密钥；未设置时使用浏览器密码。 |
| `R2_REGION` | 否 | 默认值为 Cloudflare R2 所需的 `auto`。 |
| `R2_ROOT_PREFIX` | 否 | 可选的额外路径限制，例如 `shared/photos`。 |

凭据和密码绝不能使用 `NEXT_PUBLIC_` 前缀。不要将真实值写入源码、`README.md`、`.env.example`、截图或 Git 提交。`.gitignore` 会忽略本地 `.env*` 文件，但保留空值模板 `.env.example`。

设置变量后，重启或重新部署 Dock，打开 `/` 并输入浏览器密码。会话使用 HttpOnly、SameSite=Strict Cookie；生产环境启用 Secure，并在 12 小时后过期。未通过会话验证的列表和下载 API 请求会被拒绝。`R2_ROOT_PREFIX` 会由 Dock 额外执行路径限制；建议同时使用服务商提供的存储桶范围密钥。

密码接口会在内存中限制失败次数：每个运行实例每 15 分钟最多六次。无服务器实例之间不会共享这份内存，因此应使用强密码；如果站点或存储桶包含敏感数据，可再加 Cloudflare Access、WAF 或等效的边缘访问控制。

## 开发检查

```bash
pnpm lint
pnpm build
```

## 设计与 API 参考

- [Material 3 Expressive](https://m3.material.io/blog/building-with-m3-expressive)
- [Cloudflare R2 JavaScript SDK 指南](https://developers.cloudflare.com/r2/examples/aws/aws-sdk-js-v3/)
- [R2 S3 API 兼容性](https://developers.cloudflare.com/r2/api/s3/api/)
- [R2 API Token 与权限](https://developers.cloudflare.com/r2/api/tokens/)
