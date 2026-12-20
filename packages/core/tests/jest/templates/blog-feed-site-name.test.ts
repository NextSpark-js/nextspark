/**
 * @jest-environment node
 *
 * The feed carries the blog's one site name (#725), not a fixed "My Blog": it comes from the route, so lib/feed stays pure.
 */
jest.mock('next/server', () => ({ connection: async () => undefined }))
jest.mock('@nextsparkjs/core/lib/utils/base-url', () => ({ resolveAppUrl: () => 'https://example.com' }))
jest.mock('@/lib/public-posts', () => ({ getFeedPosts: async () => [] }), { virtual: true })
jest.mock('@/lib/site', () => ({ SITE_NAME: 'Ana Notes' }), { virtual: true })
jest.mock('@/lib/plain-text', () => jest.requireActual('../../../templates/projects/blog/lib/plain-text'), { virtual: true })
jest.mock('@/lib/feed', () => jest.requireActual('../../../templates/projects/blog/lib/feed'), { virtual: true })

import { GET } from '../../../templates/projects/blog/templates/feed.xml/route'

test('the feed channel is titled with the site name', async () => {
  const xml = await (await GET()).text()
  expect(xml).toContain('<title>Ana Notes</title>')
  expect(xml).not.toContain('My Blog')
})
