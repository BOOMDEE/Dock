# Dock Remote Parser

## 用你自己的服务器，按需处理更大的文档

Dock Remote Parser 是 Dock 的可选、自托管解析节点方案：当前 Cloudflare Worker 解析路径继续作为默认；只有用户明确选择并授权某个已配对节点处理当前文件时，任务才会离开 Worker。没有连接节点时，Dock 继续使用现有 Worker 能力。

> **当前状态：项目设计与服务器安装骨架阶段。** 当前 Dock 公共网站/MCP 尚未接入节点配对、私有任务 API 或远端任务路由；本仓库中的解析节点适用于本地容器验证，不要将它视为可直接连接生产 Dock 的服务。

<div class="remote-actions">
  <a class="remote-primary" href="/remote-parser/architecture">阅读架构</a>
  <a class="remote-secondary" href="/remote-parser/security">查看安全模型</a>
  <a class="remote-secondary" href="https://github.com/BOOMDEE/dock-parser-server">当前本地 MCP 服务</a>
  <a class="remote-secondary" href="https://github.com/BOOMDEE/dock-remote-parser">离线 CLI 原型</a>
</div>

![远端解析任务流：用户显式选择自有节点，节点向 Dock 拉取任务并通过限时单对象凭证读取与写回结果](/remote-parser/flow.svg)

## 设计原则

- **默认留在现有路径：** Worker 路径不变；连接服务器是可选设置，逐任务授权是另一道确认。
- **用户掌握节点：** 节点由用户自行安装、配对、限额、更新、轮换密钥和撤销。
- **只让任务携带标识：** 队列只传 Job ID；节点从固定 Dock API 领取任务，再取得该任务专属的短时文件凭证。
- **不做静默转发：** Worker 达到限制时，给出可选项；未确认前不把文件发给服务器。
- **隔离已有公开 MCP：** Dock 当前公开、免登录的只读 MCP 不会自动调用个人节点，也不会把用户节点暴露给匿名调用者。
- **先验证，再承诺：** 新的最大文件大小、格式覆盖和性能基准，须由真实文件与资源限制测试确定。

## 已知边界

Dock MCP 当前文档将 PDF/现代 Office 源文件上限标为 500 MiB，返回文本上限为 128 KiB；这不是对真实 500 MiB 文件完整解析或返回全文的保证。本地 212 MB PDF 五进程实验也因现有输出上限而出现 `truncated=true`；稀疏 500 MiB 测试只读取约 3 MiB 数据。中等文件继续默认走 Worker；更大的可用范围和完整度仍需真实样本基准验证，远端节点的资源配置也不能替代此验证。详见[实验记录与能力边界](/remote-parser/experiments)。

当前规范的自托管本地 HTTP MCP 服务是 [`BOOMDEE/dock-parser-server`](https://github.com/BOOMDEE/dock-parser-server)：它只读取 Dock 公开 PDF，不提供账户配对或远端任务 API。另有独立的 [`BOOMDEE/dock-remote-parser`](https://github.com/BOOMDEE/dock-remote-parser) 离线 Python PDF CLI 原型，它禁用网络、没有 MCP/HTTP 入口，也不是远端任务节点。跨仓库计划：[`Dock — Large Document Parsing`](https://github.com/users/BOOMDEE/projects/2)。

主分支的[个人解析服务器说明](/guide/parser-server)对应当前 Node HTTP MCP 服务；本专题的用户自有远端节点则是需要逐任务确认、私有任务 API 与队列的后续设计，目前尚未实现。离线 CLI 不会被用作网络服务或生产节点；三者保持边界清楚，彼此尚未接通。

## 文档导航

- [系统架构与任务流](/remote-parser/architecture)
- [Worker 实验记录与能力边界](/remote-parser/experiments)
- [威胁模型与安全要求](/remote-parser/security)
- [本地安装与容器验证](/remote-parser/installation)
- [节点 API 与配对协议草案](/remote-parser/protocol)
- [分阶段计划与验收门槛](/remote-parser/roadmap)

<style>
.remote-actions { display: flex; flex-wrap: wrap; gap: 12px; margin: 28px 0; }
.remote-actions a { border-radius: 999px; padding: 10px 18px; font-weight: 650; text-decoration: none; }
.remote-primary { background: var(--vp-c-brand-1); color: white !important; }
.remote-secondary { border: 1px solid var(--vp-c-divider); color: var(--vp-c-text-1) !important; }
</style>
