const MCP_URL = 'https://dock.boomdee.dpdns.org/mcp'

const HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="Dock MCP 接入说明：支持 OAuth 2.1（免 OAuth 公开模式 / GitHub 所有者模式）、文档内容提取、限流与每日配额。">
  <meta name="robots" content="index,follow">
  <title>Dock MCP · 使用文档</title>
  <style>
    :root{color-scheme:light;--ink:#12263a;--muted:#516579;--paper:#f5f7fa;--card:#fff;--line:#dce4ec;--teal:#087e83;--teal-soft:#e1f4f2;--violet:#6846b8;--shadow:0 16px 42px rgba(24,48,71,.09)}
    *{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:radial-gradient(900px 400px at 90% -10%,#e2edf9 0,transparent 70%),var(--paper);color:var(--ink);font:16px/1.65 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
    a{color:var(--teal);text-decoration-thickness:1px;text-underline-offset:3px}.shell{width:min(960px,calc(100% - 32px));margin:0 auto}.topbar{display:flex;justify-content:space-between;align-items:center;padding:24px 0;color:var(--muted);font-size:14px}.brand{display:flex;gap:10px;align-items:center;color:var(--ink);font-weight:750;letter-spacing:.02em}.mark{display:grid;place-items:center;width:34px;height:34px;border-radius:12px;background:var(--ink);color:#fff;font-size:14px}.topbar a{font-weight:650;text-decoration:none}
    .hero{padding:54px 0 42px}.eyebrow{display:inline-flex;align-items:center;gap:8px;padding:6px 11px;border-radius:999px;background:var(--teal-soft);color:#08686c;font-size:13px;font-weight:700}.dot{width:7px;height:7px;background:#16a085;border-radius:50%}h1{max-width:750px;margin:18px 0 12px;font-size:clamp(36px,7vw,64px);letter-spacing:-.055em;line-height:1.04}.hero p{max-width:660px;margin:0;color:var(--muted);font-size:18px}.endpoint{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-top:28px;padding:14px 16px;background:#12263a;color:#fff;border-radius:16px;box-shadow:var(--shadow)}.endpoint small{display:block;color:#aac0d5;font-size:12px}.endpoint code{font-size:15px;word-break:break-all}.pill{margin-left:auto;padding:5px 10px;border-radius:999px;background:#d7f6ec;color:#125c47;font-size:12px;font-weight:800}
    main{display:grid;gap:18px;padding-bottom:54px}.card{background:var(--card);border:1px solid var(--line);border-radius:22px;padding:26px;box-shadow:var(--shadow)}.card h2{margin:0 0 8px;font-size:22px;letter-spacing:-.025em}.lead{margin:0 0 18px;color:var(--muted)}.install{padding:17px 18px;border:1px solid #273e53;border-radius:14px;background:#142a3d;color:#e9f2fa;overflow:auto;font:14px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre}.tools{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.tool{padding:16px;border:1px solid var(--line);border-radius:16px;background:#fcfdff}.tool code{color:var(--violet);font-weight:750;font-size:14px}.tool p{margin:7px 0 0;color:var(--muted);font-size:14px}.limits{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.metric{padding:17px;border-radius:16px;background:linear-gradient(145deg,#edf6f7,#f8fbfc);border:1px solid #d9eaeb}.metric strong{display:block;font-size:26px;letter-spacing:-.04em}.metric span{color:var(--muted);font-size:13px}.unit-list{margin:14px 0 0;padding-left:20px;color:var(--muted)}.notice{padding:14px 16px;border-left:3px solid #d79835;background:#fff8e9;border-radius:0 12px 12px 0;color:#624b24}.footer{padding:8px 0 34px;color:var(--muted);font-size:13px}.footer a{font-weight:650}
    @media(max-width:640px){.hero{padding:35px 0 28px}.hero p{font-size:16px}.card{padding:20px;border-radius:18px}.tools,.limits{grid-template-columns:1fr}.endpoint{align-items:flex-start}.pill{margin-left:0}.topbar{padding:18px 0}}
  </style>
</head>
<body>
  <div class="shell">
    <header class="topbar"><div class="brand"><span class="mark">D</span><span>Dock MCP</span></div><a href="https://dock.boomdee.dpdns.org/">打开 Dock ↗</a></header>
    <section class="hero">
      <span class="eyebrow"><span class="dot"></span>OAuth 2.1 · 只读 · 支持公开与所有者模式</span>
      <h1>让 AI 助手<br>找到 Dock 里的文件。</h1>
      <p>通过 MCP 浏览目录、搜索文件、查看元信息、读取文本或提取 PDF、Word、PPT、Excel 正文，也可获取下载链接。授权页提供「在不使用OAuth的情况下继续」（仅公开文件）和「使用GitHub继续」（所有者可读取 <code>folder.yaml</code> 保护目录）。</p>
      <div class="endpoint"><div><small>MCP Streamable HTTP endpoint</small><code>${MCP_URL}</code></div><span class="pill">ONLINE</span></div>
    </section>
    <main>
      <section class="card" id="connect">
        <h2>连接方式</h2>
        <p class="lead">在支持远程 MCP OAuth 2.1 的客户端中新增 HTTP MCP 服务并填入下方地址，连接时会打开授权页供选择访问方式。</p>
        <pre class="install">{
  "mcpServers": {
    "dock": {
      "url": "${MCP_URL}"
    }
  }
}</pre>
        <p class="lead" style="margin:14px 0 0">支持 RFC 9728 / RFC 8414 自动发现、RFC 7591 动态客户端注册与 PKCE S256。</p>
      </section>
      <section class="card" id="tools">
        <h2>可用工具</h2>
        <p class="lead">全部工具只读；MCP 不提供上传、删除、改名或写入能力。</p>
        <div class="tools">
          <article class="tool"><code>browse_directory</code><p>浏览目录，支持分页和下一页游标。</p></article>
          <article class="tool"><code>search_files</code><p>按文件路径或名称搜索当前授权范围内可见的文件，最多返回 50 条。</p></article>
          <article class="tool"><code>get_file_info</code><p>读取当前授权范围内文件的名称、大小和修改时间等元信息。</p></article>
          <article class="tool"><code>get_download_link</code><p>生成下载地址：公开文件为站内地址，所有者受保护文件为短时签名地址，不返回存储桶地址或密钥。</p></article>
          <article class="tool"><code>read_text_file</code><p>读取常见文本和源代码文件，单文件最多 128 KiB。</p></article>
          <article class="tool"><code>read_file_content</code><p>提取文本、PDF、现代 Word/PPT/Excel 文档内容；PDF/Office 源文件最多 500 MiB、Office XML 展开总量最多 500 MiB、返回正文最多 128 KiB。公开模式中，PDF 可按同一文件的逻辑页范围分给最多五个 Worker 并行提取，Office 按完整 XML ZIP entry 分组（DOCX 通常只有一个 document.xml entry，因此只用一个分片 Worker）；所有者模式当前在主 Worker 内直接读取 R2 并顺序解析，接近 500 MiB 的大文件可能触发 Worker CPU 限制。Excel（.xlsx/.xlsm）当前仅提取原始 XML 的 <code>&lt;t&gt;</code>/<code>&lt;v&gt;</code> 文本，不按单元格回查共享字符串表（sharedStrings.xml），因此不能保证完整还原表格语义。扫描件、加密 PDF 或不兼容的 PDF 编码可能无法提取正文。</p></article>
        </div>
      </section>
      <section class="card" id="limits">
        <h2>速率与每日配额</h2>
        <p class="lead">限额按来源 IP 计；服务端只保存 IP 的 SHA-256 摘要。每日配额按 UTC 午夜重置。</p>
        <div class="limits">
          <div class="metric"><strong>30</strong><span>次请求 / 分钟 / IP</span></div>
          <div class="metric"><strong>500</strong><span>配额单位 / 天 / IP</span></div>
          <div class="metric"><strong>10,000</strong><span>配额单位 / 天 / 全站</span></div>
        </div>
        <ul class="unit-list">
          <li>目录浏览、文件信息、下载链接和基础协议请求：各 1 单位。</li>
          <li>读取文本文件：5 单位；解析文件内容和文件搜索：各 10 单位。</li>
          <li>同一 NAT 或共享出口后的客户端共用 IP 配额；全站额度用尽时，服务会在下一个 UTC 日恢复。</li>
        </ul>
      </section>
      <section class="card" id="privacy">
        <h2>访问范围与隐私</h2>
        <p class="lead">在 <code>folder.yaml</code> 中标记为 <code>owner</code> 的目录与文件仅限 GitHub 所有者会话读取；未授权或「在不使用OAuth的情况下继续」不会看到受保护路径，上传桶与存储凭据始终不对外开放。</p>
        <div class="notice">受保护文件的下载链接为短时 HMAC 签名地址；下载时还必须提供有效的所有者 Bearer Token 或网页所有者会话 Cookie，单独持有链接无法下载。公开文件仍可按公开模式正常访问。</div>
      </section>
    </main>
    <footer class="footer">Dock MCP · <a href="https://github.com/BOOMDEE/Dock">源项目</a> · 基于 <a href="https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http">MCP Streamable HTTP</a></footer>
  </div>
</body>
</html>`

export default {
  async fetch(request) {
    const url = new URL(request.url)
    if (url.pathname !== '/' && url.pathname !== '/index.html') {
      return new Response('Not found.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method not allowed.', { status: 405, headers: { Allow: 'GET, HEAD' } })
    }
    const headers = {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=3600',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    }
    return new Response(request.method === 'HEAD' ? null : HTML, { status: 200, headers })
  },
}
