#!/usr/bin/env bash
# 构建 Cloudflare Workers 静态资源目录 dist/（前端、站点索引和图库）。
set -euo pipefail

cd "$(dirname "$0")/.."

if [ ! -d "node_modules" ]; then
  if command -v pnpm >/dev/null 2>&1; then
    pnpm install --frozen-lockfile
  else
    npm install
  fi
fi

if command -v pnpm >/dev/null 2>&1; then
  pnpm build
else
  npm run build
fi

node --import tsx scripts/buildSiteFiles.ts
cp -R _headers og-cover.jpg data thumbs img dist/

echo "dist ready:"
du -sh dist
find dist -type f | wc -l
