/**
 * @jest-environment node
 *
 * The home is the blog's archive (#725): `/posts` and `/posts/page/search` keep core's page and point their canonical at `/`.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pageMetadata } from '@nextsparkjs/core/lib/seo/page-metadata'
import { withHomeCanonical } from '../../../templates/projects/blog/lib/archive-canonical'

const blog = join(__dirname, '../../../templates/projects/blog')

test('the canonical and og:url become the home; the texts and robots of core\'s metadata stay', () => {
  const core = { ...pageMetadata({ title: 'Posts', description: 'Browse all posts', path: '/posts' }), robots: { index: false, follow: true } }
  const meta = withHomeCanonical(core)
  const home = pageMetadata({ title: 'Posts', description: 'Browse all posts', path: '/' })
  expect(meta.alternates).toEqual(home.alternates)
  expect(String((meta.alternates as { canonical: string }).canonical)).not.toContain('/posts')
  expect(meta.openGraph).toEqual(home.openGraph)
  expect(meta.title).toBe('Posts')
  expect(meta.robots).toEqual({ index: false, follow: true })
})

test('the two pages are core\'s archive factories over the posts config, with only the metadata wrapped', () => {
  const list = readFileSync(join(blog, 'templates/(public)/posts/page.tsx'), 'utf8')
  const search = readFileSync(join(blog, 'templates/(public)/posts/page/search/page.tsx'), 'utf8')
  expect(list).toMatch(/export default createPublicArchiveRoute\(postEntityConfig\)/)
  expect(list).toMatch(/withHomeCanonical\(await createPublicArchiveMetadata\(postEntityConfig\)\(\)\)/)
  expect(search).toMatch(/export default createPublicArchiveSearchRoute\(postEntityConfig\)/)
  expect(search).toMatch(/withHomeCanonical\(await createPublicArchiveSearchMetadata\(postEntityConfig\)\(\)\)/)
  for (const source of [list, search]) expect(source).not.toMatch(/searchParams|dynamic|revalidate/)
})

test('/posts/page/N is core\'s page with noindex and follow, since its order is not the home\'s', () => {
  const pages = readFileSync(join(blog, 'templates/(public)/posts/page/[page]/page.tsx'), 'utf8')
  expect(pages).toMatch(/export default createPublicArchivePageRoute\(postEntityConfig\)/)
  expect(pages).toMatch(/export async function generateStaticParams\(\) \{\s*return createPublicArchiveStaticParams\(postEntityConfig\)\(\)/)
  expect(pages).toMatch(/\.\.\.\(await createPublicArchivePageMetadata\(postEntityConfig\)\(props\)\), robots: \{ index: false, follow: true \}/)
  expect(pages).not.toMatch(/withHomeCanonical/)
})
