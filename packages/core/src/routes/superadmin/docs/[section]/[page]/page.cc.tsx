/**
 * Superadmin documentation page for a host with `cacheComponents` on (variant of ./page).
 *
 * Same page and metadata; what differs is what Next.js refuses under Cache Components:
 * - `dynamicParams = false` is left out. A section/page pair that is not listed renders on demand and answers
 *   notFound(); the proxy already answers 404 for a missing docs page before anything renders. Cache
 *   Components needs generateStaticParams to return at least one pair, so a project with no superadmin
 *   docs returns a placeholder that no page matches.
 * - `await connection()` is left out: the page awaits the role check (`requireAreaAccess`) before it reads a file, which
 *   makes the read request-time. Nothing of a superadmin document is prerendered or cached; the parse (which reads the
 *   clock) is a plain function, not a `'use cache'` one, because a cached function is a server reference and would
 *   return the document to any caller without the check. (The superadmin layout declares its content request-time too,
 *   see group-layouts.cc.)
 */
import { notFound } from 'next/navigation'
import { DOCS_REGISTRY } from '@nextsparkjs/registries/docs-registry'
import { parseMarkdownFile } from '@nextsparkjs/core/lib/docs/parser'
import { titleHeadingId } from '@nextsparkjs/core/lib/docs/heading-ids'
import { getTranslations } from 'next-intl/server'
import { BookOpen } from 'lucide-react'
import { AreaPageHeader } from '@nextsparkjs/core/components/area/AreaPageHeader'
import { DocsBreadcrumbs } from '@nextsparkjs/core/components/docs/docs-breadcrumbs'
import { DocsContent } from '@nextsparkjs/core/components/docs/docs-content'
import { requireAreaAccess } from '../../../../_internal/area-access'
import { SuperadminDocsSidebar } from '@nextsparkjs/core/components/docs/superadmin-docs-sidebar'
import { resolveRegistryDoc } from '@nextsparkjs/core/lib/docs/registry-doc'
import type { Metadata } from 'next'
import { generateStaticParams as listDocsParams } from './page'

interface SuperadminDocsPageProps {
  params: Promise<{
    section: string
    page: string
  }>
}

export async function generateStaticParams() {
  const params = await listDocsParams()
  return params.length > 0 ? params : [{ section: '_', page: '_' }]
}

/**
 * The parsed document of a section/page pair, or null when it is not a superadmin doc. Not a `'use cache'` function: that
 * would be a server reference returning superadmin docs to whoever calls it, with no access check. The page checks the
 * role first, so the read is request-time and may read the clock.
 */
async function loadDoc(sectionSlug: string, pageSlug: string) {
  const doc = resolveRegistryDoc(DOCS_REGISTRY.superadmin, 'superadmin', sectionSlug, pageSlug)
  if (!doc) return null

  const { metadata, html } = await parseMarkdownFile(doc.filePath)
  return { sectionTitle: doc.sectionTitle, metadata, html }
}

export async function generateMetadata({ params }: SuperadminDocsPageProps): Promise<Metadata> {
  const { section: sectionSlug, page: pageSlug } = await params

  const t = await getTranslations('superadmin.docs')
  const section = DOCS_REGISTRY.superadmin.find(s => s.slug === sectionSlug)
  if (!section) return { title: t('pageNotFound') }

  const page = section.pages.find(p => p.slug === pageSlug)
  if (!page) return { title: t('pageNotFound') }

  const title = page.title || pageSlug.replace(/-/g, ' ')
  return {
    title: t('metaTitle', { title }),
    description: t('metaDescription', { title }),
    robots: 'noindex, nofollow'
  }
}

export default async function SuperadminDocsDetailPage({ params }: SuperadminDocsPageProps) {
  const { section: sectionSlug, page: pageSlug } = await params
  await requireAreaAccess('superadmin')

  const doc = await loadDoc(sectionSlug, pageSlug)
  if (!doc) notFound()
  const { metadata, html } = doc
  const tCommon = await getTranslations('common')
  const t = await getTranslations('superadmin.docs')

  return (
    <div className="space-y-6" data-cy="superadmin-docs-page">
      <AreaPageHeader icon={BookOpen} tone="red" title={t('indexTitle')} subtitle={t('indexIntro')} />
      <div className="flex gap-8">
        <aside className="hidden lg:block w-64 shrink-0">
          <SuperadminDocsSidebar sections={DOCS_REGISTRY.superadmin} />
        </aside>

        <div className="flex-1 max-w-4xl">
          <DocsBreadcrumbs
            label={tCommon('a11y.breadcrumb')}
            items={[
              { label: t('breadcrumbSuperAdmin'), href: '/superadmin' },
              { label: t('breadcrumbDocs'), href: '/superadmin/docs' },
              { label: doc.sectionTitle },
              { label: metadata.title }
            ]}
          />

          <article className="mt-8 prose prose-slate dark:prose-invert max-w-none">
            <h2 id={titleHeadingId(metadata.title)} className="text-4xl font-bold mb-2">{metadata.title}</h2>
            {metadata.description && (
              <p className="text-xl text-muted-foreground mb-8">{metadata.description}</p>
            )}

            <DocsContent html={html} />
          </article>
        </div>
      </div>
    </div>
  )
}
