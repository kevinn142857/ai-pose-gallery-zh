import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { buildGallery } from '../scripts/buildGallery'
import { verifyGallery } from '../scripts/verifyGallery'
import { COSTUME_FILES, filterGalleryItems, filterRecipe, filterSnapshot, isNsfwPose, NSFW_COSTUME_CATEGORIES } from '../src/api/contentPolicy'
import type { CostumeItem, PoseGroup, PoseItem, PortraitItem } from '../src/types/gallery'
import { localAssetsAndProxyPlugin } from '../vite.config'

function pose(id: string, 体系: string): PoseItem {
  return { id, 体系, 姿势编号: id, 分类: '站立', 姿势名称: id, 角度: '正面', 检索: id, 原图: `img/${id}.png`, 缩略图: `thumbs/${id}.jpg` }
}

function costume(id: string, 分类: string, 敏感 = false): CostumeItem {
  return { id, 分类, 敏感, 服装名称: id, 标签: ['共用'], 关键词: '', 检索: id, 原图: `img/${id}.webp`, 缩略图: `thumbs/${id}.webp`, 预览图: `img/${id}.webp` }
}

const standard = pose('normal_front', '全身单人・标准系')
const excluded = pose('hidden_front', '全身单人・性感系')
const swim = costume('swim', '泳装')
const sensitive = { ...costume('flag', '泳装', true), source: 'charadb' as const }

test('姿势按体系排除，服装按分类或敏感标记排除，保留泳装、人像和普通条目', () => {
  const upper = pose('upper', '上半身单人')
  assert.deepEqual(filterGalleryItems([standard, upper, excluded, pose('pair', '双人缠绵')]), [standard, upper])
  assert.equal(isNsfwPose({ system: '双人缠绵' } as PoseGroup), true)
  const safe = { ...sensitive, id: 'safe', 敏感: false }
  const shisei = { ...costume('dress', '汉服'), source: 'shisei' as const }
  assert.deepEqual(filterGalleryItems([swim, costume('a', '内衣・睡衣'), costume('b', '性感穿搭'), sensitive, safe, shisei]), [swim, safe, shisei])
  const portrait = { id: 'portrait', 分区: '人像' } as PortraitItem
  assert.deepEqual(filterGalleryItems([portrait]), [portrait])
})

test('旧配方与快照清除受限引用，保留普通引用和上传内容', () => {
  const recipe = { pose: excluded, costume: sensitive, portrait: null, extraImages: [] }
  assert.deepEqual(filterRecipe(recipe), { ...recipe, pose: null, costume: null })
  const record = { id: 'history', snapshot: { recipe } }
  assert.deepEqual(filterSnapshot(record).snapshot.recipe, { ...recipe, pose: null, costume: null })
  assert.equal(filterSnapshot(record).id, record.id)
  const safe = { ...recipe, pose: standard, costume: swim }
  assert.deepEqual(filterRecipe(safe), safe)
  const upload = { ...standard, source: 'upload' as const, 体系: '上传' }
  assert.equal(filterRecipe({ ...recipe, pose: upload }).pose, upload)
})

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'gallery-'))
  function put(file: string, value: unknown) {
    const target = join(root, file)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, JSON.stringify(value))
  }
  put('data/pose.json', [excluded])
  put('data/pose-zh.json', [standard, excluded])
  put('data/portrait-zh.json', [])
  for (const file of COSTUME_FILES) put('data/' + file, [])
  put('data/costume-zh.json', [swim, costume('hidden', '性感穿搭')])
  put('data/costume-anime-zh.json', [{ ...sensitive, 分类: '日常' }])
  put('data/costume-shisei-zh.json', [{
    ...costume('dress', '汉服'), 预览图: 'https://example.com/front.webp',
    views: [{ label: '背面', 预览图: 'img/views/back.webp' }],
  }])
  for (const lang of ['en', 'th']) {
    put(`data/i18n/${lang}/poses.json`, { normal: '普通', hidden: '排除' })
    put(`data/i18n/${lang}/costumes.json`, { swim: '泳装', dress: '汉服', hidden: '排除', flag: '排除' })
    put(`data/i18n/${lang}/terms.json`, { 共用: '共用', 背面: '背面', 日常: '排除', 性感穿搭: '排除', 其他: '无法对应' })
  }
  const kept = [standard.原图, standard.缩略图, 'img/depth/normal_front.webp', 'thumbs/depth/normal_front.webp',
    swim.原图, swim.缩略图, 'img/dress.webp', 'thumbs/dress.webp', 'img/views/back.webp']
  const blocked = [excluded.原图, excluded.缩略图, 'img/depth/hidden_front.webp', 'thumbs/depth/hidden_front.webp',
    'img/hidden.webp', 'thumbs/hidden.webp', sensitive.原图, sensitive.缩略图, 'img/unlisted.png']
  for (const file of [...kept, ...blocked]) put(file, file)
  return { root, kept, blocked, put }
}

test('构建仅写入保留的目录项、翻译和图片，缺少深度图时报错', () => {
  const { root, kept, blocked, put } = fixture()
  const output = join(root, 'dist')
  const read = (file: string) => JSON.parse(readFileSync(join(output, 'data', file), 'utf8'))
  assert.deepEqual(buildGallery(root, output), { kept: 3, excluded: 3, copied: kept.length })
  for (const file of kept) assert.ok(existsSync(join(output, file)), file)
  for (const file of [...blocked, 'data/pose.json']) assert.ok(!existsSync(join(output, file)), file)
  assert.deepEqual(read('pose-zh.json'), [standard])
  assert.deepEqual(read('costume-zh.json'), [swim])
  assert.deepEqual(read('costume-anime-zh.json'), [])
  for (const lang of ['en', 'th']) {
    assert.deepEqual(read(`i18n/${lang}/poses.json`), { normal: '普通' })
    assert.deepEqual(read(`i18n/${lang}/costumes.json`), { swim: '泳装', dress: '汉服' })
    assert.deepEqual(read(`i18n/${lang}/terms.json`), { 共用: '共用', 背面: '背面', 其他: '无法对应' })
  }
  put('img/new.png', '新图')
  put('data/pose-zh.json', [{ ...standard, 原图: 'img/new.png' }])
  assert.throws(() => buildGallery(root, output), /ENOENT.*img\/depth\/new\.webp/)
})

test('正常构建后通过图库核对', () => {
  const { root, kept } = fixture()
  const output = join(root, 'dist')
  buildGallery(root, output)
  const result = verifyGallery(root, output)
  assert.equal(result.data, 12)
  assert.equal(result.pictures, kept.length)
  assert.equal(result.excluded, 3)
})

test('核对仍能发现数据清单、翻译内容和图片集合的差异', () => {
  for (const [file, value, error] of [
    ['img/unlisted.png', '未引用', /多余的发布文件：img\/unlisted\.png/],
    ['data/i18n/en/terms.json', {}, /数据或翻译不符：data\/i18n\/en\/terms\.json/],
    ['data/extra.json', [], /多余的发布文件：data\/extra\.json/],
  ] as const) {
    const { root, put } = fixture()
    const output = join(root, 'dist')
    buildGallery(root, output)
    put(join('dist', file), value)
    assert.throws(() => verifyGallery(root, output), error)
  }
})

test('输出混入已排除的姿势深度图时报告路径和条目 id', () => {
  const { root, put } = fixture()
  const output = join(root, 'dist')
  buildGallery(root, output)
  put('dist/thumbs/depth/hidden_front.webp', '深度图')
  assert.throws(() => verifyGallery(root, output), /thumbs\/depth\/hidden_front\.webp.*id：hidden_front/)
})

test('输出 JSON 混入已排除的条目或翻译键时报告文件和 id', () => {
  const { root, put } = fixture()
  const output = join(root, 'dist')
  buildGallery(root, output)
  put('dist/data/pose-zh.json', [standard, excluded])
  assert.throws(() => verifyGallery(root, output), /data\/pose-zh\.json.*id：hidden_front/)
  put('dist/data/pose-zh.json', [standard])
  put('dist/data/i18n/th/costumes.json', { swim: '泳装', flag: '排除' })
  assert.throws(() => verifyGallery(root, output), /data\/i18n\/th\/costumes\.json.*id：flag/)
})

test('临时排除汉服后，构建和核对都会跟随配置处理 Shisei 的嵌套视角图', (t) => {
  const { root, put } = fixture()
  const original = join(root, 'original')
  const output = join(root, 'dist')
  buildGallery(root, original)
  assert.ok(existsSync(join(original, 'img/views/back.webp')))
  verifyGallery(root, original)

  NSFW_COSTUME_CATEGORIES.add('汉服')
  t.after(() => { NSFW_COSTUME_CATEGORIES.delete('汉服') })
  buildGallery(root, output)
  assert.deepEqual(JSON.parse(readFileSync(join(output, 'data/costume-shisei-zh.json'), 'utf8')), [])
  assert.ok(!existsSync(join(output, 'img/views/back.webp')))
  assert.equal(verifyGallery(root, output).excluded, 4)
  put('dist/img/views/back.webp', '背面')
  assert.throws(() => verifyGallery(root, output), /img\/views\/back\.webp.*id：dress/)
})

test('开发与预览中间件均过滤数据，拒绝未发布的图片和上游文件', () => {
  const { root, blocked } = fixture()
  for (const hook of ['configureServer', 'configurePreviewServer'] as const) {
    const plugin = localAssetsAndProxyPlugin(root)
    let serve: (req: { url: string }, res: object, next: () => void) => void
    const middlewares = { use(handler: typeof serve) { serve = handler } }
    const configure = plugin[hook] as (server: { middlewares: typeof middlewares }) => void
    configure({ middlewares })
    function get(url: string) {
      let body = ''
      const res = { statusCode: 200, setHeader() {}, end(value: string) { body = value } }
      serve({ url }, res, () => assert.fail('请求落入了默认静态服务'))
      return { status: res.statusCode, body }
    }
    assert.deepEqual(JSON.parse(get('/data/pose-zh.json?v=1').body), [standard])
    assert.deepEqual(JSON.parse(get('/data/costume-anime-zh.json').body), [])
    assert.deepEqual(JSON.parse(get('/data/i18n/en/poses.json').body), { normal: '普通' })
    for (const file of [...blocked, 'data/pose.json']) assert.equal(get('/' + file).status, 404, file)
    assert.equal(get(`/@fs/${root}/${excluded.原图}`).status, 404)
  }
})
