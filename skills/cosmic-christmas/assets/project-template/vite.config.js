import { defineConfig } from 'vite'

// 部署沙箱会注入 PORT 环境变量；本地开发回退到 5173
const port = Number(process.env.PORT) || 5173

// https://vite.dev/config/
export default defineConfig({
  server: {
    host: '0.0.0.0',
    port,
    allowedHosts: true,
  },
  preview: {
    host: '0.0.0.0',
    port,
    allowedHosts: true,
  },
  devtools: {
    // Remove this `apply` property to enable devtools for build as well
    apply: 'serve',
  },
})
