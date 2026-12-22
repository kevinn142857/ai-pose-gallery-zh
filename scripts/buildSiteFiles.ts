import { readFileSync, writeFileSync } from 'node:fs'
import { loadEnv } from 'vite'
import { renderSiteTemplate, siteOrigin } from './siteMetadata.ts'

// 与 vite build 使用相同的生产环境变量及优先级。Vite 已清空旧的 dist。
const origin = siteOrigin(loadEnv('production', process.cwd(), 'VITE_SITE_URL').VITE_SITE_URL)
for (const file of ['robots.txt', 'sitemap.xml']) {
  if (file === 'sitemap.xml' && !origin) continue
  writeFileSync(`dist/${file}`, renderSiteTemplate(readFileSync(file, 'utf8'), origin))
}
