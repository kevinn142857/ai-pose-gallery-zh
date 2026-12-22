import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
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
