import { readFileSync } from 'node:fs'
import path from 'node:path'

// 构建时按 data/ 里的图库数据计算首页描述用到的数字，与首页统计卡片的口径一致。
const COSTUME_FILES = ['costume-zh.json', 'costume-anime-zh.json', 'costume-gia-anime-zh.json', 'costume-shisei-zh.json']

interface PoseRow {
  id: string
  体系: string
  姿势编号?: string
}

export interface SiteStats {
  total: number
  poseImages: number
  poseGroups: number
  costumes: number
  portraits: number
}

export function siteStats(root: string): SiteStats {
  const read = (file: string): unknown[] => JSON.parse(readFileSync(path.join(root, 'data', file), 'utf8'))
  const poses = read('pose-zh.json') as PoseRow[]
  // 分组口径同 src/api/gallery.ts 的 buildPoseGroups，测试里核对两者一致。
  const poseGroups = new Set(poses.map((x) => `${x.体系}|${x.姿势编号 || x.id}`)).size
  const costumes = COSTUME_FILES.reduce((sum, file) => sum + read(file).length, 0)
  const portraits = read('portrait-zh.json').length
  return { total: poses.length + costumes + portraits, poseImages: poses.length, poseGroups, costumes, portraits }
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
