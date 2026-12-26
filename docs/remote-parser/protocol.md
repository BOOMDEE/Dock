# 节点 API 与配对协议草案

> **协议状态：设计草案，尚未由 Dock 生产 API 实现。** 下述字段用于跨仓库评审和测试契约，不是可调用接口。

## 安全模型概要

节点使用固定的 Dock API origin 发起出站连接。任务消息不包含可选 URL；文件数据通过服务端签发的短时对象凭证传输。节点凭据每节点唯一，并受绑定账户 ACL 限制。

未来版本可以通过版本化 JSON API 实现以下动作。精确路径、认证 header、数据格式和兼容性策略须在 API 实现 PR 中定稿。

## 配对生命周期

1. 已登录账户在 Dock Web 发起配对，服务端生成不可预测、单次、短时 pairing code。
2. 管理员在自己的服务器运行安装器，并输入 pairing code。安装器只连接固定 Dock API origin；不接受从网页内容或单个任务返回的 API origin。
3. 控制面校验 code 的账户、期限、使用状态和速率限制，创建节点记录并返回此节点的一次性随机凭据。
4. 凭据加密存储在服务器权限受限的配置目录中；只保存不可逆校验值于 Dock；响应一旦泄露后不可再次读取原始凭据。
5. 管理员可以查看节点最后心跳、版本和资源配额，轮换凭据或立即吊销。吊销后不得领取新任务，已签发临时对象凭证快速过期。

## Job 消息（概念）

队列消息只包含：

```json
{
  "job_id": "opaque-random-id"
}
```

它不包含文件名、正文、用户输入 URL、预签名 URL、账户凭据或回调地址。节点通过认证的固定任务 API 领取该 ID 的任务，并收到最小元数据，例如 `attempt_id`、`lease_expires_at`、格式标签、声明字节数与 SHA-256。节点不得把任务 ID 作为跨账户凭证；每个读取/更新操作仍需通过认证和 ACL。

## 任务范围与一次性对象凭证

任务领取之后，节点向 Dock 请求该 Job 的上传/下载能力。签发服务校验：节点当前绑定、任务账户和节点相同、状态允许、租约有效、输入对象属于该任务，并且用户已显式授权。

输入权限：单个私有对象、只读 GET、短时有效。结果权限：不同的单个私有对象、只写 PUT、短时有效。对象 key 由服务端生成且限定 Job 前缀。大型对象可使用 multipart 流程；上传分片、完成/中止请求仍须限定到该对象并设置时效和资源上限。

节点校验下载实际字节数和 SHA-256，解析后把有界结果写至结果对象。Dock 控制 API 再校验回执签名、节点、目标账户、Job ID、租约、哈希和一次性 nonce。任何字段不匹配都拒绝提交，并在脱敏审计记录中保留错误类别。

## 签名与幂等要求

待实现的签名方案须是标准、审阅过的 HMAC-SHA-256 或等效公钥机制，覆盖规范化方法、路径、时间戳、nonce、node ID、job ID、owner ID、attempt ID、输入哈希和请求体摘要。服务端通过短时窗口和 nonce 存储拒绝重放；比较签名使用恒定时间操作。签名 secret 每个节点独立，不可在多租户间共用。

领取与完成均按 Job ID + attempt ID 幂等。过期/已撤销租约不能完成任务。重复回执只能得到原结果或无副作用错误，不能覆盖任何其他任务输出。

## 状态与响应

- 领取无任务：返回空队列/短轮询建议，不返回其他账户任务信息。
- 任务租约过期：要求重新领取，旧 attempt 的回执失效。
- 解析失败：只接受有界的错误类别码，不要求发送堆栈或原始正文。
- 取消/撤销：节点尽快停止对应解析并删除临时副本；控制面拒绝之后的结果上传。
- 对浏览器与 MCP 返回的正文：继续应用现有输出上限或明确新的独立上限；不能因远端能力变大而自动返回巨型响应。

## 未定参数

初始文件大小、最大页数、并发、队列可见性超时、租约/心跳、预签名时效、保留时间、回调重试策略、解析输出格式和兼容版本须经过资源测试与安全审查后确定。Cloudflare 平台上限与费用会随请求体、CPU、存储和队列使用方式变化，不能只凭配置推断。

## 官方技术参考

- [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- [R2 presigned URLs](https://developers.cloudflare.com/r2/api/s3/presigned-urls/)
- [R2 multipart uploads](https://developers.cloudflare.com/r2/objects/upload-objects/)
- [R2 CORS](https://developers.cloudflare.com/r2/buckets/cors/)
- [Cloudflare Queues batching and retries](https://developers.cloudflare.com/queues/configuration/batching-retries/)
