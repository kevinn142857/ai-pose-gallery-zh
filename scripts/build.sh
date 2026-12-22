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
node --import tsx scripts/buildGallery.ts
cp _headers og-cover.jpg dist/
node --import tsx scripts/verifyGallery.ts

echo "dist 构建完成"
du -sh dist
find dist -type f | wc -l
