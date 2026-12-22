import type { CostumeItem, PortraitItem, PoseGroup, PoseItem, RecipeState } from '../types/gallery.ts'

export const POSE_FILE = 'pose-zh.json'
export const COSTUME_FILES = ['costume-zh.json', 'costume-anime-zh.json', 'costume-gia-anime-zh.json', 'costume-shisei-zh.json']
export const PORTRAIT_FILE = 'portrait-zh.json'

export const NSFW_POSE_SYSTEMS = new Set(['全身单人・性感系', '双人缠绵'])
export const NSFW_COSTUME_CATEGORIES = new Set(['内衣・睡衣', '性感穿搭'])

export function isNsfwPoseSystem(system: string): boolean {
  return NSFW_POSE_SYSTEMS.has(system)
}

export function isNsfwPose(item: PoseItem | PoseGroup): boolean {
  return isNsfwPoseSystem('体系' in item ? item.体系 : item.system)
}

export function isNsfwCostumeCategory(category: string): boolean {
  return NSFW_COSTUME_CATEGORIES.has(category)
}

export function isNsfwCostume(item: CostumeItem): boolean {
  return Boolean(item.敏感) || isNsfwCostumeCategory(item.分类)
}

export type GalleryItem = PoseItem | CostumeItem | PortraitItem

export function filterGalleryItems<T extends GalleryItem>(items: T[]): T[] {
  return items.filter((item) => {
    if ('体系' in item) return !isNsfwPose(item)
    if ('分类' in item) return !isNsfwCostume(item)
    return true
  })
}

// 旧配方和生成快照保存的是条目对象。保留上传内容，丢弃没有判定字段的旧引用。
export function filterRecipe(recipe: RecipeState): RecipeState {
  const { pose, costume } = recipe
  return {
    ...recipe,
    pose: pose && (pose.source === 'upload' || (pose.体系 && !isNsfwPose(pose))) ? pose : null,
    costume: costume && (costume.source === 'upload' || (costume.分类 && !isNsfwCostume(costume))) ? costume : null,
  }
}

export function filterSnapshot<T extends { snapshot?: { recipe: RecipeState } }>(record: T): T {
  const { snapshot } = record
  if (!snapshot?.recipe) return record
  return { ...record, snapshot: { ...snapshot, recipe: filterRecipe(snapshot.recipe) } }
}

export function poseKey(id: string): string {
  return id.replace(/_(front|high|low|side|diag)$/, '')
}
