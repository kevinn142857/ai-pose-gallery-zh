import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import { renderSiteTemplate, siteOrigin } from '../scripts/siteMetadata'

function render(file: string, origin: string) {
  return renderSiteTemplate(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), origin)
}

function website(html: string) {
  const json = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)
  assert.ok(json)
  return JSON.parse(json[1])['@graph'][0]
}

test('站点根地址统一用于索引、分享图和结构化数据', () => {
  const origin = siteOrigin('https://pose.example.com/')
  assert.equal(origin, 'https://pose.example.com')
  const html = render('index.html', origin)
  for (const tag of ['rel="canonical"', 'hreflang="zh-CN"', 'property="og:url"']) {
    assert.ok(html.includes(`${tag} ${tag.startsWith('property') ? 'content' : 'href'}="${origin}/"`))
  }
  assert.ok(html.includes(`href="${origin}/sitemap.xml"`))
  for (const tag of ['property="og:image"', 'name="twitter:image"']) {
    assert.ok(html.includes(`${tag} content="${origin}/og-cover.jpg"`))
  }
  assert.equal(website(html).url, origin + '/')
  assert.equal(website(html)['@id'], origin + '/#website')
  assert.ok(render('robots.txt', origin).includes('Sitemap: ' + origin + '/sitemap.xml'))
  assert.ok(render('sitemap.xml', origin).includes(`<loc>${origin}/</loc>`))
})

test('未设置站点地址时省略依赖绝对地址的字段，保留有效的 JSON-LD', () => {
  const origin = siteOrigin()
  const html = render('index.html', origin)
  assert.doesNotMatch(html, /__SITE_ORIGIN__|canonical|hreflang|sitemap\.xml|og:url|og:image|twitter:(image|site|creator)|data-website-id/)
  assert.equal(website(html).url, undefined)
  assert.equal(website(html)['@id'], undefined)
  assert.equal(render('robots.txt', origin).trim(), 'User-agent: *\nAllow: /')
})

test('拒绝非 HTTPS、带路径、凭据或查询参数的站点配置', () => {
  for (const value of ['http://pose.example.com', 'https://pose.example.com/app', 'https://user@pose.example.com', 'https://pose.example.com/?test']) {
    assert.throws(() => siteOrigin(value))
  }
})

test('首页描述与前端过滤、分组及汇总一致，模板里不留占位符', async (t) => {
  const { renderStats, siteStats } = await import('../scripts/siteStats')
  const stats = siteStats(new URL('..', import.meta.url).pathname)
  assert.equal(stats.total, stats.poseImages + stats.costumes + stats.portraits)
  // 直接给前端查询返回未过滤的原始数据，检验运行时也会执行排除规则。
  t.mock.method(globalThis, 'fetch', async (url: string) =>
    new Response(readFileSync(new URL('..' + url, import.meta.url), 'utf8')))
  const { posesQuery, costumesQuery, portraitsQuery } = await import('../src/api/gallery')
  const client = new QueryClient()
  const poses = await client.fetchQuery(posesQuery)
  const costumes = await client.fetchQuery(costumesQuery)
  const portraits = await client.fetchQuery(portraitsQuery)
  assert.equal(stats.costumes, costumes.length)
  assert.equal(stats.portraits, portraits.length)
  assert.equal(stats.total, poses.items.length + costumes.length + portraits.length)
  assert.equal(stats.poseGroups, poses.groups.length)
  assert.equal(stats.poseImages, poses.items.length)
  const html = renderStats(render('index.html', ''), stats)
  assert.doesNotMatch(html, /__STAT_|CC0|name="author"/)
  assert.ok(html.includes(`${stats.total.toLocaleString('en-US')} 张参考图（${stats.poseGroups} 组`))
  assert.ok(website(html).description.startsWith(stats.total.toLocaleString('en-US')))
})
