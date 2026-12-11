# 匿名上传后端

上传接口是匿名互联网功能，采用独立私有 S3 兼容桶、multipart 上传和签名会话令牌。

## API 流程

1. `POST /api/upload`，`action: "initiate"`：提交模式、文件名、类型和必填的 `expectedLength`。服务端创建不可预测对象键和 multipart upload，并返回分片规划及 HMAC 签名 `sessionToken`。
2. `POST /api/upload`，`action: "part-urls"`：提交令牌、键、上传 ID 和分片编号。每批最多请求四个短期 `PUT` URL，并返回每片必须发送的 `contentLength`。客户端应保存每个 `ETag`。
3. `POST /api/upload`，`action: "complete"`：服务端核对 `ListParts`、ETag、分片大小、完整分片集合和最终对象大小后完成上传。
4. `POST /api/upload`，`action: "abort"`：验证令牌后取消未完成的 multipart upload。
5. 分享 `/api/upload/download?key=...`：服务端先检查对象，再返回短期只读下载重定向；响应使用 `Cache-Control: no-store`。

服务端不会信任客户端上报的最终大小。EveryoneDrop 的有效期取完成对象的 `LastModified` 加 24 小时，过期后路由会拒绝访问。物理删除依赖上传桶生命周期，不能保证在链接到期的同一时刻完成。

## 桶生命周期

为 `everyonedrop/` 配置一天后到期，并单独清理未完成的 multipart upload。普通对象位于 `uploads/` 前缀。匿名功能可能产生存储和请求费用，请在部署平台或 WAF 配置限流。

仓库已有测试覆盖规范化请求哈希、令牌过期和篡改、大小边界、分片规划、Unicode 文件名和分享过期计算；真实 R2 浏览器测试已验证 10 MiB 普通文件流程，2 GiB 传输和自然过期尚未端到端运行。
