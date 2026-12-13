/**
 * @jest-environment jsdom
 *
 * Categories and tags in the blog's create and edit pages (#717): the team's categories are offered as checkboxes and linked
 * to the post once it exists, the tags are saved with the post, and a failure of the categories never loses the post or
 * empties the categories it has.
 */
import { Suspense } from 'react'
import { act, fireEvent, render, waitFor } from '@testing-library/react'
import { state } from './helpers/blog-taxonomy'

const push = jest.fn()
jest.mock('@nextsparkjs/core/contexts/TeamContext', () => ({ useTeamContext: () => ({ currentTeam: { id: 'team-1' } }) }))
jest.mock('@/lib/published-at', () => jest.requireActual('../../../templates/projects/blog/lib/published-at'), { virtual: true })
jest.mock('@/lib/post-taxonomy', () => jest.requireActual('./helpers/blog-taxonomy').taxonomyModule(), { virtual: true })
jest.mock('@/components/editor/TaxonomyFields', () => jest.requireActual('../../../templates/projects/blog/components/editor/TaxonomyFields'), { virtual: true })
jest.mock('next-intl', () => jest.requireActual('./helpers/blog-intl').blogIntl('en'))
jest.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }))
jest.mock('@/components/editor/WysiwygEditor', () => ({ WysiwygEditor: () => null }), { virtual: true })
jest.mock('@/components/editor/FeaturedImageUpload', () => ({ FeaturedImageUpload: () => null }), { virtual: true })

import Create from '../../../templates/projects/blog/templates/dashboard/(main)/posts/create/page'
import Edit from '../../../templates/projects/blog/templates/dashboard/(main)/posts/[id]/edit/page'
import { parseTags, sameIds } from '../../../templates/projects/blog/lib/post-taxonomy'

const fetchMock = jest.fn()
const cy = (name: string) => document.querySelector(`[data-cy="${name}"]`) as HTMLInputElement
const type = (name: string, value: string) => fireEvent.change(cy(name), { target: { value } })
const flush = async () => { for (let i = 0; i < 10; i++) await act(async () => {}) }
const bodyOf = (call: number) => JSON.parse(fetchMock.mock.calls[call][1].body)

beforeEach(() => {
  push.mockReset()
  fetchMock.mockReset()
  state.categories = [{ id: 'c1', name: 'AI' }, { id: 'c2', name: 'SaaS' }, { id: 'c3', name: 'Travel' }]
  state.linked = []
  state.save.mockReset().mockResolvedValue(undefined)
  global.fetch = fetchMock as unknown as typeof fetch
})

describe('tags and ids', () => {
  test('tags are trimmed, lower case, without repeats or empty ones, at most 10', () => {
    expect(parseTags(' AI, Machine   Learning ,ai,, ')).toEqual(['ai', 'machine learning'])
    expect(parseTags('')).toEqual([])
    expect(parseTags(Array.from({ length: 12 }, (_, i) => `t${i}`).join(','))).toHaveLength(10)
    expect(parseTags('x'.repeat(60))[0]).toHaveLength(40)
  })
  test('the same ids in any order are the same selection', () => {
    expect(sameIds(['a', 'b'], ['b', 'a'])).toBe(true)
    expect(sameIds(['a'], ['a', 'b'])).toBe(false)
    expect(sameIds([], [])).toBe(true)
  })
})

describe('create', () => {
  const ok = { ok: true, status: 201, json: async () => ({ data: { id: 'p9' } }) }

  test('offers the categories of the team, saves the tags with the post and links the categories once the post exists', async () => {
    fetchMock.mockResolvedValue(ok)
    render(<Create />)
    await flush()
    expect(Array.from(document.querySelectorAll('[data-cy^="post-create-category-"]'))).toHaveLength(3)
    type('post-create-title', 'Hello')
    fireEvent.click(cy('post-create-category-c1'))
    fireEvent.click(cy('post-create-category-c3'))
    type('post-create-tags', 'AI, Startups')
    await act(async () => { fireEvent.click(cy('post-create-save')) })

    expect(bodyOf(0).tags).toEqual(['ai', 'startups'])
    expect(state.save).toHaveBeenCalledTimes(1)
    expect(state.save).toHaveBeenCalledWith(expect.any(Function), 'team-1', 'p9', ['c1', 'c3'])
    expect(push).toHaveBeenCalledWith('/dashboard/posts/p9/edit')
  })

  test('no category chosen: nothing is linked; the same selection saved again is not sent again, a changed one is', async () => {
    fetchMock.mockResolvedValue(ok)
    render(<Create />)
    await flush()
    type('post-create-title', 'Hello')
    await act(async () => { fireEvent.click(cy('post-create-save')) })
    expect(state.save).not.toHaveBeenCalled()

    fireEvent.click(cy('post-create-category-c2'))
    await act(async () => { fireEvent.click(cy('post-create-save')) })
    await act(async () => { fireEvent.click(cy('post-create-save')) })
    expect(state.save).toHaveBeenCalledTimes(1)
    expect(state.save.mock.calls[0][3]).toEqual(['c2'])

    fireEvent.click(cy('post-create-category-c2')) // taken back
    await act(async () => { fireEvent.click(cy('post-create-save')) })
    expect(state.save).toHaveBeenCalledTimes(2)
    expect(state.save.mock.calls[1][3]).toEqual([])
  })

  test('when linking the categories fails the post is kept, the error says so, the page stays and the next save links them again', async () => {
    fetchMock.mockResolvedValue(ok)
    state.save.mockRejectedValueOnce(new Error('403'))
    render(<Create />)
    await flush()
    type('post-create-title', 'Hello')
    fireEvent.click(cy('post-create-category-c1'))
    await act(async () => { fireEvent.click(cy('post-create-save')) })
    expect(cy('post-create-error').textContent).toBe('The post was saved, but its categories were not: 403')
    expect(push).not.toHaveBeenCalled()

    await act(async () => { fireEvent.click(cy('post-create-save')) })
    expect(fetchMock.mock.calls[1][1].method).toBe('PATCH') // the post exists now: it is updated, not created again
    expect(state.save).toHaveBeenCalledTimes(2)
    expect(push).toHaveBeenCalledWith('/dashboard/posts/p9/edit')
  })

  test('a team without categories says so and links to where they are made', async () => {
    state.categories = []
    render(<Create />)
    await flush()
    expect(cy('post-create-categories').textContent).toContain('There are no categories yet.')
    expect(cy('post-create-categories').querySelector('a')?.getAttribute('href')).toBe('/dashboard/categories')
  })
})

describe('edit', () => {
  const params = Object.assign(Promise.resolve({ id: 'p1' }), { status: 'fulfilled', value: { id: 'p1' } })
  async function renderEdit(extra: Record<string, unknown> = {}) {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ data: { id: 'p1', title: 'Hi', slug: 'hi', content: '', excerpt: '', featuredImage: null, featured: false, status: 'draft', publishedAt: null, tags: ['ai', 'saas'], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', ...extra } }) })
    render(<Suspense fallback={null}><Edit params={params} /></Suspense>)
    await waitFor(() => expect(cy('post-edit-title')).not.toBeNull())
    await flush()
    fetchMock.mockClear()
  }

  test('shows the categories and tags the post has', async () => {
    state.linked = ['c2']
    await renderEdit()
    expect(cy('post-edit-category-c1').checked).toBe(false)
    expect(cy('post-edit-category-c2').checked).toBe(true)
    expect(cy('post-edit-tags').value).toBe('ai, saas')
  })

  test('saving sends the tags with the post, then replaces the categories only when they changed', async () => {
    state.linked = ['c2']
    await renderEdit()
    await act(async () => { fireEvent.click(cy('post-edit-save')) })
    expect(bodyOf(0).tags).toEqual(['ai', 'saas'])
    expect(state.save).not.toHaveBeenCalled()

    fireEvent.click(cy('post-edit-category-c1'))
    type('post-edit-tags', 'ai')
    await act(async () => { fireEvent.click(cy('post-edit-save')) })
    expect(bodyOf(1).tags).toEqual(['ai'])
    expect(state.save).toHaveBeenCalledTimes(1)
    expect(state.save).toHaveBeenCalledWith(expect.any(Function), 'team-1', 'p1', ['c2', 'c1'])
  })

  test('when the categories of the post could not be read, saving does not touch them', async () => {
    const taxonomy = jest.requireMock('@/lib/post-taxonomy')
    const original = taxonomy.fetchPostCategoryIds
    taxonomy.fetchPostCategoryIds = async () => { throw new Error('500') }
    try {
      await renderEdit()
      expect(cy('post-edit-error').textContent).toContain('could not be loaded')
      fireEvent.click(cy('post-edit-category-c1'))
      await act(async () => { fireEvent.click(cy('post-edit-save')) })
      expect(state.save).not.toHaveBeenCalled()
    } finally {
      taxonomy.fetchPostCategoryIds = original
    }
  })

  test('a failure linking the categories shows the error and keeps the unsaved changes marker', async () => {
    state.linked = []
    state.save.mockRejectedValueOnce(new Error('boom'))
    await renderEdit()
    fireEvent.click(cy('post-edit-category-c1'))
    await act(async () => { fireEvent.click(cy('post-edit-save')) })
    expect(cy('post-edit-error').textContent).toContain('its categories were not: boom')
    expect(cy('post-unsaved-indicator')).not.toBeNull()
  })
})
