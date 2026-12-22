import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { readGallery } from './galleryAssets.ts'

export function buildGallery(root: string, output: string) {
  const { json, images, kept, excluded } = readGallery(root)
  function destination(file: string) {
    const target = path.join(output, file)
    mkdirSync(path.dirname(target), { recursive: true })
    return target
  }
  for (const [file, body] of json) writeFileSync(destination(file), body)
  for (const file of images) copyFileSync(path.join(root, file), destination(file))
  return { kept, excluded, copied: images.size }
}

if (process.argv[1] === import.meta.filename) {
  const { kept, excluded, copied } = buildGallery(process.cwd(), 'dist')
  console.log(`图库保留 ${kept} 条，排除 ${excluded} 条，复制图片 ${copied} 个。`)
}
