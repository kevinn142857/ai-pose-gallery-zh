import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { collectItemPaths, readGallery } from './galleryAssets.ts'

function checkFiles(actual: Set<string>, expected: Set<string>) {
  for (const file of actual) assert.ok(expected.has(file), `多余的发布文件：${file}`)
  for (const file of expected) assert.ok(actual.has(file), `缺少发布文件：${file}`)
}

function checkIds(file: string, body: string, excludedIds: Set<string>) {
  // 同时检查嵌套条目的值和翻译表的键，按完整编号匹配。
  try {
    JSON.parse(body, function (key, value) {
      if (!Array.isArray(this) && excludedIds.has(key)) throw new Error(`发现已排除的 id：${key}`)
      if (typeof value === 'string' && excludedIds.has(value)) throw new Error(`发现已排除的 id：${value}`)
      return value
    })
  } catch (error) {
    throw new Error(`${file}：${error instanceof Error ? error.message : error}`, { cause: error })
  }
}

export function verifyGallery(root: string, distDir: string) {
  const { json, images, excludedItems } = readGallery(root)
  const excludedIds = new Set(excludedItems.map((item) => item.id))
  const excludedImages = new Map<string, string>()
  for (const item of excludedItems) {
    for (const file of collectItemPaths(item)) excludedImages.set(file, item.id)
  }

  const data = new Map<string, string>()
  const pictures = new Set<string>()
  let files = 0
  let bytes = 0
  for (const relative of readdirSync(distDir, { recursive: true, encoding: 'utf8' })) {
    const fullPath = path.join(distDir, relative)
    const stat = statSync(fullPath)
    if (!stat.isFile()) continue
    files++
    bytes += stat.size
    const file = relative.split(path.sep).join('/')
    const id = excludedImages.get(file)
    if (id !== undefined) throw new Error(`发现已排除的图片：${file}（id：${id}）`)
    if (/^(img|thumbs)\//.test(file)) pictures.add(file)
    if (file.startsWith('data/')) {
      const body = readFileSync(fullPath, 'utf8')
      if (file.endsWith('.json')) checkIds(file, body, excludedIds)
      data.set(file, body)
    }
  }

  checkFiles(new Set(data.keys()), new Set(json.keys()))
  for (const [file, body] of data) {
    assert.ok(body === json.get(file), `数据或翻译不符：${file}`)
  }
  checkFiles(pictures, images)
  return { data: data.size, pictures: pictures.size, excluded: excludedItems.length, files, bytes }
}

if (process.argv[1] === import.meta.filename) {
  const { data, pictures, excluded, files, bytes } = verifyGallery(process.cwd(), 'dist')
  console.log(`图库检查通过：已核对 ${data} 份数据、${pictures} 个图片文件，未发现已排除的 ${excluded} 条记录或对应文件。`)
  console.log(`dist 共 ${files} 个文件，${bytes} 字节。`)
}
