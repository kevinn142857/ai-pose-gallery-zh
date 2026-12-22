// 只接受 HTTPS 站点根地址。限制主机字符，避免把未转义的配置写入 HTML、JSON 或 XML。
export function siteOrigin(value?: string): string {
  const input = value?.trim()
  if (!input) return ''
  if (!/^https:\/\/[a-z0-9.-]+(?::\d+)?\/?$/i.test(input)) {
    throw new Error('VITE_SITE_URL 应为 HTTPS 根地址，例如 https://pose.example.com')
  }
  return new URL(input).origin
}

// 模板中每个可选字段独占一行。JSON-LD 的可选属性放在必填属性前，删除后仍是合法 JSON。
export function renderSiteTemplate(source: string, origin: string): string {
  if (origin) return source.replaceAll('__SITE_ORIGIN__', origin)
  return source.split('\n')
    .filter(line => !line.includes('__SITE_ORIGIN__') && !line.includes('property="og:image:'))
    .join('\n')
}
