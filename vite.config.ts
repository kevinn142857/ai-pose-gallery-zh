import fs from 'node:fs'
import { handleProxy as forwardProxy } from './functions/api/proxy.ts'
import { renderSiteTemplate, siteOrigin } from './scripts/siteMetadata.ts'
import { readGallery } from './scripts/galleryAssets.ts'
import { renderStats, siteStats } from './scripts/siteStats.ts'
import path from 'node:path'
import { Readable } from 'node:stream'
import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const MIME: Record<string, string> = {
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
}

// 开发与预览时：
// 1. 使用与构建相同的过滤结果，仅提供白名单内的图库素材
// 2. 提供 /api/proxy 同源转发接口，解决 DashScope (Qwen) / 火山方舟 (Doubao) 官方接口的浏览器 CORS 限制
export function localAssetsAndProxyPlugin(rootDir = import.meta.dirname): Plugin {
  const gallery = readGallery(rootDir)
  const stats = siteStats(rootDir, gallery)
  let origin = ''
  const staticFiles = new Set(['/og-cover.jpg'])

  const handleProxy = async (req: any, res: any) => {
    try {
      const method = req.method || 'POST'
      const headers = new Headers()
      for (const [key, value] of Object.entries(req.headers)) {
        if (typeof value === 'string') headers.set(key, value)
      }
      // Share production validation, body limits, redirects and response headers.
      const body = method === 'GET' || method === 'HEAD' ? undefined : Readable.toWeb(req) as ReadableStream<Uint8Array>
      const request = new Request('http://localhost/api/proxy', {
        method, headers, body, ...(body ? { duplex: 'half' } : {}),
      } as RequestInit)
      const upstream = await forwardProxy({ request, env: { PROXY_ALLOWED_ORIGINS: process.env.PROXY_ALLOWED_ORIGINS } })
      res.statusCode = upstream.status
      upstream.headers.forEach((value, key) => res.setHeader(key, value))
      res.end(Buffer.from(await upstream.arrayBuffer()))
    } catch (err: any) {
      res.statusCode = 502
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.end(JSON.stringify({ error: { message: err?.message || 'Proxy request failed' } }))
    }
  }

  const serve = (req: any, res: any, next: any) => {
    const rawUrl = (req.url || '').split('?')[0]
    if (rawUrl === '/api/proxy') {
      void handleProxy(req, res)
      return
    }
    let decoded: string
    try {
      decoded = path.posix.normalize(decodeURIComponent(rawUrl).replaceAll('\\', '/'))
    } catch {
      res.statusCode = 400
      res.end()
      return
    }
    // 同时拦住 Vite 的文件系统路径，避免未收录的文件落到默认静态中间件。
    if (decoded.startsWith('/@fs/')) {
      decoded = '/' + path.relative(rootDir, path.resolve('/', decoded.slice(5)))
    }
    const file = decoded.slice(1)
    const body = gallery.json.get(file)
    if (body !== undefined) {
      res.setHeader('Content-Type', MIME['.json'])
      res.setHeader('Cache-Control', 'no-store')
      res.end(body)
      return
    }
    if (!staticFiles.has(decoded) && !/^\/(data|thumbs|img)\//i.test(decoded)) return next()
    const filePath = path.join(rootDir, file)
    if ((!staticFiles.has(decoded) && !gallery.images.has(file)) || !fs.existsSync(filePath)) {
      res.statusCode = 404
      res.end()
      return
    }
    const ext = path.extname(filePath).toLowerCase()
    if (decoded === '/robots.txt' || decoded === '/sitemap.xml') {
      if (!origin && decoded === '/sitemap.xml') {
        res.statusCode = 404
        res.end()
        return
      }
      res.setHeader('Content-Type', MIME[ext])
      res.end(renderSiteTemplate(fs.readFileSync(filePath, 'utf8'), origin))
      return
    }
    res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream')
    res.setHeader('Cache-Control', 'no-store')
    fs.createReadStream(filePath).pipe(res)
  }

  return {
    name: 'local-assets-and-proxy-plugin',
    config: () => ({ define: { __GALLERY_STATS__: JSON.stringify(stats) } }),
    configResolved(config) {
      origin = siteOrigin(config.env.VITE_SITE_URL)
    },
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => renderStats(renderSiteTemplate(html, origin), stats),
    },
    configureServer(server) {
      // 只有开发服务器读取模板。预览时直接使用 dist 里按构建环境生成的文件。
      staticFiles.add('/robots.txt').add('/sitemap.xml')
      server.middlewares.use(serve)
    },
    configurePreviewServer(server) {
      server.middlewares.use(serve)
    },
  }
}

// 本地 ComfyUI 同源代理：浏览器请求 /comfy/* → ComfyUI（默认 Desktop 端口 8000）
// 这样无需修改 ComfyUI 的 --enable-cors-header 白名单。可用环境变量 COMFYUI_URL 指定其他地址。
const COMFYUI_URL = process.env.COMFYUI_URL || 'http://127.0.0.1:8000'
const comfyProxy = {
  '/comfy': {
    target: COMFYUI_URL,
    changeOrigin: true,
    ws: true,
    rewrite: (p: string) => p.replace(/^\/comfy/, '') || '/',
    configure: (proxy: any) => {
      // ComfyUI 对带 Origin 的跨源请求做校验，代理转发时去掉浏览器 Origin，按同源请求处理
      proxy.on('proxyReq', (proxyReq: any) => proxyReq.removeHeader('origin'))
      proxy.on('proxyReqWs', (proxyReq: any) => proxyReq.removeHeader('origin'))
    },
  },
}

export default defineConfig({
  publicDir: false,
  plugins: [
    localAssetsAndProxyPlugin(),
    tanstackRouter({ target: 'react', autoCodeSplitting: true }),
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: { '@': path.resolve(import.meta.dirname, './src') },
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'react-vendor', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: 'tanstack-vendor', test: /node_modules[\\/]@tanstack[\\/]/ },
            { name: 'ui-vendor', test: /node_modules[\\/](radix-ui|@radix-ui|lucide-react|sonner)[\\/]/ },
          ],
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: comfyProxy,
  },
  preview: {
    proxy: comfyProxy,
  },
})
