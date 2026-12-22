import { createFileRoute } from '@tanstack/react-router'
import { Section } from '@/components/common/FormSection'
import { PageHeader } from '@/components/common/PageHeader'
import { t, tn } from '@/i18n'
import { CHARADB_NOTICE_URL } from '@/lib/charadb'
import { COSTUME_SITES, SHISEI_SOURCE_URLS } from '@/lib/costumeSources'

export const Route = createFileRoute('/credits')({
  staticData: { title: '素材出处' },
  component: CreditsPage,
})

const upstream = 'https://github.com/anhao/ai-pose-gallery-zh'

function CreditsPage() {
  const gia = t('ギア（@giaaibusi）')
  const local = t('图片随站分发')
  const remote = t('图片从原站在线加载')
  const groups = [
    {
      title: t('姿势与人像'),
      sources: [
        { name: t('ギア姿势库（白模）'), author: gia, site: 'https://ai-pose-gallery.pages.dev/', images: local },
        { name: t('ギア姿势库（深度图）'), author: gia, site: 'https://ai-pose-depth-gallery.pages.dev/', images: local },
        {
          name: t('ギア人像库'), author: gia, site: 'https://ai-portrait-gallery.pages.dev/', images: local,
          note: t('上游 README 标注为 CC0 1.0'),
        },
      ],
    },
    {
      title: t('服装穿搭库'),
      sources: [
        { name: t('ギア · 写实'), author: gia, site: COSTUME_SITES.gia, images: local },
        {
          name: t('Shisei 中国历代服装'), author: 'Shisei / wquguru', site: COSTUME_SITES.shisei, images: local,
          license: SHISEI_SOURCE_URLS.license, label: t('图片许可证（CC0）'),
        },
        { name: t('ギア · 动漫服装'), author: gia, site: COSTUME_SITES['gia-anime'], images: remote },
        {
          name: 'CharaDB', author: 'たき AI (@taki_auto)', site: COSTUME_SITES.charadb, images: remote,
          license: CHARADB_NOTICE_URL, label: t('原作者说明'),
        },
      ],
    },
  ]

  return (
    <>
      <PageHeader title={t('素材出处')} />
      {groups.map(({ title, sources }) => (
        <Section key={title} title={title} className={sources.length === 3 ? '@lg/section:grid-cols-3' : undefined}>
          {sources.map((source) => (
            <div key={source.site} className="space-y-2.5 rounded-2xl bg-background p-4 text-xs leading-relaxed text-muted-foreground">
              <h3 className="text-sm font-semibold text-foreground">
                <a href={source.site} target="_blank" rel="noopener noreferrer" className="underline hover:text-foreground">{source.name}</a>
              </h3>
              <p>{source.author} · {source.images}</p>
              <p>
                {'note' in source && <>{source.note} · </>}
                {'license' in source ? (
                  <a href={source.license} target="_blank" rel="noopener noreferrer" className="underline hover:text-foreground">{source.label}</a>
                ) : t('许可或使用说明原文：未找到')}
              </p>
            </div>
          ))}
        </Section>
      ))}
      <Section title={t('开源项目')} className="@lg/section:grid-cols-1">
        <p className="rounded-2xl bg-background p-4 text-xs leading-relaxed text-muted-foreground">
          {tn('本站基于 Anhao 的开源项目 {project}。代码采用 {license}，不覆盖 img/、thumbs/ 和 data/ 中的图片及原始数据。', {
            project: <a href={upstream} target="_blank" rel="noopener noreferrer" className="underline hover:text-foreground">ai-pose-gallery-zh</a>,
            license: <a href={`${upstream}/blob/main/LICENSE`} target="_blank" rel="noopener noreferrer" className="underline hover:text-foreground">{t('MIT 协议')}</a>,
          })}
        </p>
      </Section>
    </>
  )
}
