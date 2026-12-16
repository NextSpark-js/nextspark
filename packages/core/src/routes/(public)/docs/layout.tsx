import { Suspense } from 'react'
import { DocsLayout } from '@nextsparkjs/core/components/docs/docs-layout'
import { DocsSidebar } from '@nextsparkjs/core/components/docs/docs-sidebar'
import { DOCS_REGISTRY } from '@nextsparkjs/registries/docs-registry'
import { sel } from '@nextsparkjs/core/selectors/public'
import { getPublicTranslations } from '@nextsparkjs/core/lib/i18n/public-translations'

export default async function DocsLayoutPage({
  children
}: {
  children: React.ReactNode
}) {
  // Only show public docs in this layout
  const sections = DOCS_REGISTRY.public
  const t = await getPublicTranslations('docs.index')

  return (
    <DocsLayout>
      <DocsSidebar sections={sections} />
      <div className="docs-main flex-1 p-6 lg:p-8" data-cy={sel('public.docs.mainContent')}>
        {/* docs-main (styles/docs.css) keeps this box from counting its content in its width: a flex child is as wide as its widest
            content (a code block, a table) otherwise, and the column would be wider than the screen. The class is here, in a server
            component, because one in DocsLayout (a client component) is JavaScript. */}
        <Suspense fallback={<div className="animate-pulse">{t('loading')}</div>}>
          {children}
        </Suspense>
      </div>
    </DocsLayout>
  )
}
