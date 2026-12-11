# 快速开始

## 前置条件

- Node.js 18 或更新版本
- pnpm
- 一个已配置的 S3 兼容读取桶

## 安装并启动

在仓库根目录执行：

```bash
pnpm install
cp .env.example .env.local
# 编辑 .env.local，填入服务端存储配置
pnpm dev
```

启动后访问 Next.js 开发服务器显示的本地地址。完整变量说明见[环境变量](/guide/configuration)。

## 生产检查

```bash
pnpm lint
pnpm build
```

如果要验证上传后端的单元测试，可运行：

```bash
pnpm test:upload
```

不要把真实密钥写入 `.env.example`、源码、截图或提交；`.env*` 本地文件由仓库忽略规则处理。
