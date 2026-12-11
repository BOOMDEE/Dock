# 环境变量

所有变量都应配置在服务端环境或本地被忽略的 `.env.local` 中。读取桶和上传桶使用不同凭据。

## 目录读取

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `R2_ACCOUNT_ID` | 是，除非设置 `R2_ENDPOINT` | 用于拼接 Cloudflare R2 默认 HTTPS 端点。 |
| `R2_ENDPOINT` | 否 | 其他 S3 兼容服务或自定义 HTTPS 端点。 |
| `R2_ACCESS_KEY_ID` | 是 | 仅有读取权限的访问密钥 ID。 |
| `R2_SECRET_ACCESS_KEY` | 是 | 读取密钥。 |
| `R2_BUCKET` | 是 | Dock 允许读取的单一桶。 |
| `R2_REGION` | 否 | 默认 `auto`。 |
| `R2_ROOT_PREFIX` | 否 | 可选路径边界，例如 `shared/photos`。 |

读取令牌应只拥有目标桶的 Object Read only 权限。Dock 不枚举桶，列表和下载均限制在配置的桶及根前缀内。

## 匿名上传

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `UPLOAD_R2_ACCOUNT_ID` | 否 | 与读取桶同一账户时可省略。 |
| `UPLOAD_R2_ENDPOINT` | 否 | 上传桶的 HTTPS S3 端点覆盖值。 |
| `UPLOAD_R2_ACCESS_KEY_ID` | 是 | 上传私有桶的读写密钥 ID。 |
| `UPLOAD_R2_SECRET_ACCESS_KEY` | 是 | 上传私有桶的读写密钥。 |
| `UPLOAD_R2_BUCKET` | 否 | 默认 `dock-uploads`。 |
| `UPLOAD_R2_REGION` | 否 | 默认 `auto`。 |
| `UPLOAD_SESSION_SECRET` | 是 | 高熵服务端 HMAC 密钥。 |

上传凭据只能访问私有上传桶，不要复用目录读取用的只读凭据。上传桶不应启用公开桶策略或开发 URL。
