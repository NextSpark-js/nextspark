import { notFound } from 'next/navigation'
import { DOCS_REGISTRY } from '@nextsparkjs/registries/docs-registry'
import { parseMarkdownFile } from '@nextsparkjs/core/lib/docs/parser'
import { DocsBreadcrumbs } from '@nextsparkjs/core/components/docs/docs-breadcrumbs'
import { DocsContent } from '@nextsparkjs/core/components/docs/docs-content'
import { sel } from '@nextsparkjs/core/selectors/public'
import { getTranslations } from 'next-intl/server'
import { getPublicTranslations } from '@nextsparkjs/core/lib/i18n/public-translations'
import path from 'path'
import { pageMetadata } from '@nextsparkjs/core/lib/seo/page-metadata'
import { docDescription, docImage } from '@nextsparkjs/core/lib/docs/page-meta'
import { titleHeadingId } from '@nextsparkjs/core/lib/docs/heading-ids'
import type { Metadata } from 'next'

interface DocsPageProps {
  params: Promise<{
    section: string
    page: string
  }>
}

// generateStaticParams below lists every public doc page, and dynamicParams =
// false answers 404 for any other section/page pair before the page renders:
// in `next dev`, and in a production build that prerenders this route, which
// it does when the app's locale is fixed (see isLocaleFixed). An app that reads
// the locale from the request renders the route on demand, where Next has no
// prerendered list to check, and the notFound() calls below cannot set the
// status either: they run inside the (public) layout's Suspense boundary, after
// the response head has gone out with a 200. For those requests the proxy answers
// 404 before anything renders (isMissingDocsPage in proxy.ts).
export const dynamicParams = false

export async function generateStaticParams() {
  const params = []

  // Generate params for public docs only
  for (const section of DOCS_REGISTRY.public) {
    for (const page of section.pages) {
      params.push({
        section: section.slug,
        page: page.slug
      })
    }
  }

  return params
}

export async function generateMetadata({ params }: DocsPageProps): Promise<Metadata> {
  const resolvedParams = await params
  const { section: sectionSlug, page: pageSlug } = resolvedParams
  const notFoundTitle = (await getPublicTranslations('docs.notFound'))('title')

  const section = DOCS_REGISTRY.public.find(s => s.slug === sectionSlug)
  if (!section) return { title: notFoundTitle }

  const page = section.pages.find(p => p.slug === pageSlug)
  if (!page) return { title: notFoundTitle }

  const filePath = path.join(process.cwd(), page.path)
  const { metadata, summary } = await parseMarkdownFile(filePath)
  const tIndex = await getPublicTranslations('docs.index')

  return pageMetadata({
    title: tIndex('pageTitle', { title: metadata.title }),
    description: docDescription(metadata, summary, tIndex('pageDescription', { title: metadata.title })),
    path: `/docs/${sectionSlug}/${pageSlug}`,
    image: docImage(metadata)
  })
}

export default async function DocsPage({ params }: DocsPageProps) {
  const resolvedParams = await params
  const { section: sectionSlug, page: pageSlug } = resolvedParams
  const t = await getTranslations('docs')
  const tCommon = await getPublicTranslations('common')

  // Find section in public docs
  const section = DOCS_REGISTRY.public.find(s => s.slug === sectionSlug)
  if (!section) notFound()

  // Find page in section
  const page = section.pages.find(p => p.slug === pageSlug)
  if (!page) notFound()

  // Parse markdown file
  const filePath = path.join(process.cwd(), page.path)
  const { metadata, html } = await parseMarkdownFile(filePath)

  return (
    <div className="max-w-4xl" data-cy={sel('public.docs.pageDetail')}>
      <DocsBreadcrumbs
        label={tCommon('a11y.breadcrumb')}
        items={[
          { label: t('breadcrumbs.home'), href: '/docs' },
          { label: section.title },
          { label: metadata.title }
        ]}
      />

      <article className="mt-8 prose prose-slate dark:prose-invert max-w-none">
        <h1 id={titleHeadingId(metadata.title)} className="text-4xl font-bold mb-2">{metadata.title}</h1>
        {metadata.description && (
          <p className="text-xl text-muted-foreground mb-8">{metadata.description}</p>
        )}

        <DocsContent html={html} />
      </article>
    </div>
  )
}
