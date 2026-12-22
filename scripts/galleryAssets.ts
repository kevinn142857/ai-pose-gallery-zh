import { readFileSync } from 'node:fs'
import path from 'node:path'
import { COSTUME_FILES, filterGalleryItems, POSE_FILE, PORTRAIT_FILE, poseKey, type GalleryItem } from '../src/api/contentPolicy.ts'
import { poseImagePath, poseThumbPath } from '../src/lib/recipeImages.ts'
import type { CostumeItem, PortraitItem, PoseItem } from '../src/types/gallery.ts'

function collectPaths(value: unknown, paths: Set<string>) {
  if (typeof value === 'string' && /^(img|thumbs)\//.test(value)) {
    if (value.includes('\\') || path.posix.normalize(value) !== value) throw new Error(`无效的图片路径：${value}`)
    paths.add(value)
  } else if (value && typeof value === 'object') {
    for (const child of Object.values(value)) collectPaths(child, paths)
  }
}

export function collectItemPaths(item: GalleryItem, paths = new Set<string>()) {
  collectPaths(item, paths)
  if ('体系' in item) {
    collectPaths(poseThumbPath(item, true), paths)
    collectPaths(poseImagePath(item, true), paths)
  }
  return paths
}

// 与界面使用相同的名称、分类和标签索引。共享词条只要仍有人使用就保留。
function labelKeys(items: GalleryItem[]) {
  const poses = new Set<string>()
  const costumes = new Set<string>()
  const terms = new Set<string>()
  for (const item of items) {
    if ('体系' in item) {
      poses.add(poseKey(item.id))
      terms.add(item.体系).add(item.分类).add(item.角度)
    } else if ('分类' in item) {
      costumes.add(item.id)
      terms.add(item.分类)
      if (item.一级分类) terms.add(item.一级分类)
      for (const tag of item.标签 || []) terms.add(tag)
      for (const view of item.views || []) terms.add(view.label)
    } else {
      terms.add(item.分区).add(item.发长).add(item.发型名称).add(item.标题)
    }
  }
  return { poses, costumes, terms }
}

export function readGallery(root: string) {
  const json = new Map<string, string>()
  const images = new Set<string>()
  const all: GalleryItem[] = []
  const read = (file: string) => JSON.parse(readFileSync(path.join(root, 'data', file), 'utf8'))
  function catalog<T extends GalleryItem>(file: string) {
    const items: T[] = read(file)
    all.push(...items)
    const kept = filterGalleryItems(items)
    json.set(`data/${file}`, JSON.stringify(kept))
    for (const item of kept) collectItemPaths(item, images)
    return kept
  }
  const poses = catalog<PoseItem>(POSE_FILE)
  const costumes = COSTUME_FILES.flatMap((file) => catalog<CostumeItem>(file))
  const portraits = catalog<PortraitItem>(PORTRAIT_FILE)

  const kept = [...poses, ...costumes, ...portraits]
  const keptSet = new Set(kept)
  const excludedItems = all.filter((item) => !keptSet.has(item))
  const before = labelKeys(all)
  const after = labelKeys(kept)
  for (const lang of ['en', 'th']) {
    for (const kind of ['poses', 'costumes', 'terms'] as const) {
      const file = `i18n/${lang}/${kind}.json`
      const labels: Record<string, string> = read(file)
      for (const key of before[kind]) {
        if (!after[kind].has(key)) delete labels[key]
      }
      json.set(`data/${file}`, JSON.stringify(labels))
    }
  }
  return { json, images, poses, costumes, portraits, kept: kept.length, excluded: excludedItems.length, excludedItems }
}
