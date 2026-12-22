import { readGallery } from './galleryAssets.ts'
import type { SiteStats } from '../src/types/siteStats.d.ts'

export type { SiteStats }

export function siteStats(root: string, gallery = readGallery(root)): SiteStats {
  const { poses, costumes, portraits, images, kept } = gallery
  // 分组口径同 src/api/gallery.ts 的 buildPoseGroups，测试里核对两者一致。
  const poseGroups = new Set(poses.map((x) => `${x.体系}|${x.姿势编号 || x.id}`)).size
  return {
    total: kept, poseImages: poses.length, poseGroups, costumes: costumes.length,
    portraits: portraits.length, localImages: images.size,
  }
}

export function renderStats(source: string, stats: SiteStats): string {
  const fmt = (n: number) => n.toLocaleString('en-US')
  return source
    .replaceAll('__STAT_TOTAL__', fmt(stats.total))
    .replaceAll('__STAT_POSE_IMAGES__', fmt(stats.poseImages))
    .replaceAll('__STAT_POSE_GROUPS__', fmt(stats.poseGroups))
    .replaceAll('__STAT_COSTUMES__', fmt(stats.costumes))
    .replaceAll('__STAT_PORTRAITS__', fmt(stats.portraits))
}
