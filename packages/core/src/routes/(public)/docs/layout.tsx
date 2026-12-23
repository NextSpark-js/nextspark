import '@nextsparkjs/core/styles/docs.css'
import { DocsLayout } from '@nextsparkjs/core/components/docs/docs-layout'
import { DocsSidebar } from '@nextsparkjs/core/components/docs/docs-sidebar'
import { DOCS_REGISTRY } from '@nextsparkjs/registries/docs-registry'
import { sel } from '@nextsparkjs/core/selectors/public'

export default function DocsLayoutPage({
  children
}: {
  children: React.ReactNode
}) {
  // Only show public docs in this layout
  const sections = DOCS_REGISTRY.public

  return (
    <DocsLayout>
      <DocsSidebar sections={sections} />
      <div className="docs-main flex-1 p-6 lg:p-8" data-cy={sel('public.docs.mainContent')}>
        {/* docs-main (styles/docs.css) keeps this box from counting its content in its width: a flex child is as wide as its widest
            content (a code block, a table) otherwise, and the column would be wider than the screen. The class is here, in a server
            component, because one in DocsLayout (a client component) is JavaScript.
            No boundary of its own: a page of over 12.8 kB inside one is written at the end of the HTML as a hidden segment, and
            a reader without JavaScript finds no heading. [section]/[page] renders in place (lib/render-in-place). */}
        {children}
      </div>
    </DocsLayout>
  )
}
