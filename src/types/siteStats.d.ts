export interface SiteStats {
  total: number
  poseImages: number
  poseGroups: number
  costumes: number
  portraits: number
  localImages: number
}

declare global {
  // 由 Vite 注入，供不加载图库的页面和侧栏使用。
  const __GALLERY_STATS__: SiteStats
}
