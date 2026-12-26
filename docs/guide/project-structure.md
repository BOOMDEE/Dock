# 项目结构

| 路径 | 用途 |
| --- | --- |
| `src/pages/index.tsx` | 主页，组合上传面板、公开上传、目录和布局组件。 |
| `src/components/` | 导航、目录列表、搜索、上传、预览等 UI 组件。 |
| `src/pages/api/` | 目录、下载和上传相关服务端接口。 |
| `src/utils/r2Server.ts` | 读取桶的服务端 S3/R2 配置、路径边界和响应缓存。 |
| `docs/upload-backend.md` | 仓库原有的上传后端协议说明。 |
| `.env.example` | 服务端环境变量空模板。 |
| `docs/` | 本中文 VitePress 文档站及其独立部署入口。 |
| [`BOOMDEE/dock-parser-server`](https://github.com/BOOMDEE/dock-parser-server) | 独立自托管的本地 PDF MCP endpoint；不代理公开 Dock MCP。 |

根目录应用仍由原有 Next.js 脚本管理；文档站只读取并解释现有 README、源码和文档，不替代应用运行配置。
