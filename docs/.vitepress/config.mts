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
    ],
    search: { provider: 'local' },
    socialLinks: [{ icon: 'github', link: 'https://github.com/BOOMDEE/Dock' }],
    footer: { message: 'Dock 项目文档', copyright: '基于项目源码与仓库文档整理' },
    outline: { level: [2, 3] },
  },
})
