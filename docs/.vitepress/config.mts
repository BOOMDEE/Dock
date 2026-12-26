import { defineConfig } from 'vitepress'

export default defineConfig({
  lang: 'zh-CN',
  title: 'Dock 文档',
  description: 'Dock 公开文件目录的中文文档',
  cleanUrls: true,
  themeConfig: {
    nav: [
      { text: '首页', link: '/' },
      { text: '快速开始', link: '/guide/quickstart' },
      { text: '配置', link: '/guide/configuration' },
      { text: '远端解析节点', link: '/remote-parser/' },
      { text: '本地解析服务器', link: '/guide/parser-server' },
      { text: 'GitHub', link: 'https://github.com/BOOMDEE/Dock' },
    ],
    sidebar: [
      {
        text: '开始使用',
        items: [
          { text: '项目概览', link: '/' },
          { text: '快速开始', link: '/guide/quickstart' },
          { text: '功能说明', link: '/guide/features' },
        ],
      },
      {
        text: '配置与运维',
        items: [
          { text: '环境变量', link: '/guide/configuration' },
          { text: '匿名上传后端', link: '/guide/upload-backend' },
          { text: '个人解析服务器（预览）', link: '/guide/parser-server' },
          { text: '安全与限制', link: '/guide/security' },
        ],
      },
      {
        text: '开发',
        items: [
          { text: '本地开发与检查', link: '/guide/development' },
          { text: '项目结构', link: '/guide/project-structure' },
        ],
      },
      {
        text: '远端解析节点',
        items: [
          { text: '项目概览', link: '/remote-parser/' },
          { text: '系统架构', link: '/remote-parser/architecture' },
          { text: '实验记录与边界', link: '/remote-parser/experiments' },
          { text: '安全模型', link: '/remote-parser/security' },
          { text: '本地安装', link: '/remote-parser/installation' },
          { text: '协议草案', link: '/remote-parser/protocol' },
          { text: '路线图', link: '/remote-parser/roadmap' },
        ],
      },
    ],
    search: { provider: 'local' },
    socialLinks: [{ icon: 'github', link: 'https://github.com/BOOMDEE/Dock' }],
    footer: { message: 'Dock 项目文档', copyright: '基于项目源码与仓库文档整理' },
    outline: { level: [2, 3] },
  },
})
