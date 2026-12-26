# 本地安装与容器验证

> 本页只安装 `dock-remote-parser` 的**离线 PDF CLI 原型**，不是 Dock 远端任务节点的部署指南。Dock 节点配对、拉取任务、R2 临时凭证和生产 API 尚未实现；按以下步骤运行不会连接 Dock，也不会启动 HTTP/MCP 解析端口。

## 要求

- Linux 主机上的 Docker Engine 与 Docker Compose v2。
- [离线 CLI 原型仓库](https://github.com/BOOMDEE/dock-remote-parser)。
- 当前规范的[自托管本地 HTTP MCP 服务](/guide/parser-server)及其[仓库](https://github.com/BOOMDEE/dock-parser-server)是独立实现；它只读取 Dock 公开 PDF，不提供未来的账号配对与远端任务 API。
- 足够的临时磁盘、内存与 CPU。初始容器配置是本地验证基线，不代表生产容量或统一文件大小承诺。

## 1. 获取源码与准备目录

```sh
git clone https://github.com/BOOMDEE/dock-remote-parser.git
cd dock-remote-parser
mkdir -p data/inbox data/outbox
export PARSER_UID="$(id -u)"
export PARSER_GID="$(id -g)"
```

`data/inbox` 用于放入测试 PDF，`data/outbox` 保存抽取结果 JSON。目录仅由当前服务器管理员管理；不要放入不应由该服务器处理的文件。生产运行设计将使用每任务临时目录和自动清理，而不是长期保留此本地 smoke-test 输出。

## 2. 构建隔离容器

```sh
docker compose build --pull
```

镜像采用非 root 用户运行。Compose 模板将根文件系统设为只读、移除 Linux capabilities、启用 `no-new-privileges`、限制 CPU/内存/PID，并将容器网络禁用；当前命令行验证只处理本地挂载的文件，不监听公网接口或连接 Dock。

## 3. 解析测试 PDF

```sh
cp /path/to/sample.pdf data/inbox/sample.pdf
docker compose run --rm parser parse --input /data/inbox/sample.pdf
```

输出目录会新增以随机 ID 命名的 JSON 文件。JSON 包含文件 SHA-256、字节数、页数、最多限定长度的文字内容和截断标记；日志不输出文件名和正文。解析完成后由服务器管理员删除测试源文件与结果。

也可以运行测试：

```sh
docker compose run --rm --no-deps parser test
```

## 4. 校验限制

尝试验证：文件必须位于 `/data/inbox` 下且不能是符号链接；仅接受 PDF；文件大小、页数、解析时长和结果文本受限制。超出限制时返回通用错误，不应将原文件或解析正文写进控制台日志。

## 更新与数据清理

首次启动之前应审阅 Dockerfile 与 Compose 配置。更新应使用已审阅的版本标签/发布摘要，先备份管理员需要保留的输出，再更新镜像；不要把运行容器的长期管理权限交给 Dock。删除 `data/inbox` 和 `data/outbox` 中不再需要的数据，并在正式节点协议确定后改用自动过期的任务临时目录。

## 当前阶段限制

这个版本没有节点注册端点、HTTP 解析入口、长期访问令牌、R2 凭据、队列消费者或 Dock 回调。不要通过反向代理公开服务，也不要给它配置 Cloudflare/S3 生产密钥。下一步需先实现并评审 Dock 的账户级配对与 Job API，再加入只访问固定 Dock API 的节点拉取客户端。
