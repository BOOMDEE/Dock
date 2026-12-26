# Dock

## 面向公开文件的轻量目录

Dock 从一个 S3 兼容存储桶读取目录内容，同时使用独立的私有桶处理匿名上传。打开主页即可浏览目录、搜索文件、预览和下载内容，也可以发起普通上传或 EveryoneDrop 分享。

<div class="actions">
  <a class="primary" href="/guide/quickstart">快速开始</a>
  <a class="secondary" href="/guide/configuration">配置存储</a>
  <a class="secondary" href="https://github.com/BOOMDEE/Dock">查看 GitHub</a>
</div>

## 文档导航

- [功能说明](/guide/features)：了解浏览、预览、下载和两种上传模式。
- [环境变量](/guide/configuration)：配置读取桶与上传私有桶。
- [匿名上传后端](/guide/upload-backend)：查看 multipart 上传协议和分享链接行为。
- [个人解析服务器（预览）](/guide/parser-server)：了解独立本地 MCP 端点、安装和当前限制。
- [本地开发与检查](/guide/development)：启动项目并运行构建、Lint 和测试。
- [Dock Remote Parser](/remote-parser/)：了解可选自托管解析节点的设计、安装骨架、安全边界与实验数据。

## 重要边界

Dock 将目录读取凭据和上传凭据分开。配置根目录下的文件会被公开列出和下载；不要将 Dock 指向私密材料。所有密钥仅能放在服务端环境变量中，不要使用 `NEXT_PUBLIC_` 前缀。

<style>
.actions { display: flex; flex-wrap: wrap; gap: 12px; margin: 28px 0 48px; }
.actions a { border-radius: 999px; padding: 10px 18px; font-weight: 600; text-decoration: none; }
.primary { background: var(--vp-c-brand-1); color: white !important; }
.secondary { border: 1px solid var(--vp-c-divider); color: var(--vp-c-text-1) !important; }
</style>
