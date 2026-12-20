/**
 * @jest-environment jsdom
 *
 * The blog's create and edit pages in Spanish (#717): every text of the page, the editor toolbar and the image upload
 * included, comes from the template's `es` catalog; the same pages in English keep their English text.
 */
import { Suspense } from 'react'
import { act, render as rtlRender, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const render = (ui: React.ReactElement) => rtlRender(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>)

let mockLocale: 'es' | 'en' = 'es'
jest.mock('@nextsparkjs/core/contexts/TeamContext', () => ({ useTeamContext: () => ({ currentTeam: { id: 'team-1' } }) }))
jest.mock('@/lib/published-at', () => jest.requireActual('../../../templates/projects/blog/lib/published-at'), { virtual: true })
jest.mock('@/lib/post-taxonomy', () => jest.requireActual('./helpers/blog-taxonomy').taxonomyModule(), { virtual: true })
jest.mock('@/components/editor/TaxonomyFields', () => jest.requireActual('../../../templates/projects/blog/components/editor/TaxonomyFields'), { virtual: true })
jest.mock('@/components/editor/WysiwygEditor', () => jest.requireActual('../../../templates/projects/blog/components/editor/WysiwygEditor'), { virtual: true })
jest.mock('@/components/editor/FeaturedImageUpload', () => jest.requireActual('../../../templates/projects/blog/components/editor/FeaturedImageUpload'), { virtual: true })
jest.mock('@/lib/sanitize-post-html', () => jest.requireActual('../../../templates/projects/blog/lib/sanitize-post-html'), { virtual: true })
jest.mock('next-intl', () => ({
  useLocale: () => mockLocale,
  useTranslations: (ns: string) => jest.requireActual('./helpers/blog-intl').blogIntl(mockLocale).useTranslations(ns),
}))
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }))
jest.mock('next/image', () => ({ __esModule: true, default: () => null }))
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }))

import Create from '../../../templates/projects/blog/templates/dashboard/(main)/posts/create/page'
import Edit from '../../../templates/projects/blog/templates/dashboard/(main)/posts/[id]/edit/page'

const ENGLISH = [
  'Post Settings', 'Save Draft', 'Publish', 'Danger Zone', 'Delete Post', 'URL Slug', 'Excerpt', 'Featured Image', 'Featured Post',
  'Show on homepage', 'Click to upload', 'drag and drop', 'Start writing', 'Post title', 'Brief description', 'Bold', 'Undo', 'Preview',
  'Bullet List', 'Insert Link', 'Hide Settings', 'Show Settings', 'Shortcuts', ' word', 'Categories', 'Tags', 'no categories', 'Separated by commas', 'Status', 'Draft', 'Created:', 'Updated:', 'Back to Posts', 'Unpublish',
]
/** Everything a person can read on the page: its text, the placeholders and the tooltips of the buttons. */
const readable = () =>
  [document.body.textContent, ...Array.from(document.querySelectorAll('[placeholder],[title],[data-placeholder]')).flatMap(e => [e.getAttribute('placeholder'), e.getAttribute('title'), e.getAttribute('data-placeholder')])]
    .filter(Boolean).join(' | ')

const fetchMock = jest.fn()
const params = Object.assign(Promise.resolve({ id: 'p1' }), { status: 'fulfilled', value: { id: 'p1' } })
const post = { id: 'p1', title: 'Hola', slug: 'hola', content: '<p>x</p>', excerpt: '', featuredImage: null, featured: false, status: 'draft', publishedAt: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z' }
beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue({ ok: true, status: 200, json: async () => ({ data: post }) })
  global.fetch = fetchMock as unknown as typeof fetch
})

describe.each([['create'], ['edit']])('the %s page', page => {
  async function renderPage() {
    if (page === 'create') render(<Create />)
    else {
      render(<Suspense fallback={null}><Edit params={params} /></Suspense>)
      await waitFor(() => expect(document.querySelector('[data-cy="post-edit-title"]')).not.toBeNull())
    }
    for (let i = 0; i < 5; i++) await act(async () => {}) // the categories load
  }

  test('in Spanish shows no English text', async () => {
    mockLocale = 'es'
    await renderPage()
    const text = readable()
    for (const phrase of ENGLISH) expect(text).not.toContain(phrase)
    for (const phrase of ['Ajustes de la publicación', 'Fecha de publicación', 'Imagen destacada', 'Haz clic para subir', 'Negrita', 'Vista previa', 'Título de la publicación', 'Atajos:', ' palabra', 'Categorías', 'Etiquetas', 'Todavía no hay categorías', 'Separadas por comas']) expect(text).toContain(phrase)
    expect(text).toMatch(page === 'create' ? /Guardar borrador/ : /Zona de peligro/)
  })

  test('in English shows the English text', async () => {
    mockLocale = 'en'
    await renderPage()
    const text = readable()
    for (const phrase of ['Post Settings', 'Publish date', 'Featured Image', 'Click to upload', 'Bold (Ctrl+B)', 'Preview', 'Post title...']) expect(text).toContain(phrase)
  })
})
