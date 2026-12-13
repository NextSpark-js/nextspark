/**
 * @jest-environment jsdom
 *
 * The blog's create and edit pages: the auto-save creates the post once and later saves update it, the slug follows the
 * title only while nobody edited it and the post was never published, and a slug that is taken says so (#717).
 */
import { Suspense } from 'react'
import { act, fireEvent, render, waitFor } from '@testing-library/react'

const push = jest.fn()
jest.mock('@nextsparkjs/core/contexts/TeamContext', () => ({ useTeamContext: () => ({ currentTeam: { id: 'team-1' } }) }))
jest.mock('@/lib/post-actions', () => jest.requireActual('../../../templates/projects/blog/lib/post-actions'), { virtual: true })
jest.mock('next-intl', () => jest.requireActual('./helpers/blog-intl').blogIntl('en'))
jest.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }))
jest.mock('@/components/editor/WysiwygEditor', () => ({ WysiwygEditor: ({ onChange }: { onChange: (html: string) => void }) => { contentChange = (html: string) => act(() => onChange(html)); return null } }), { virtual: true })
jest.mock('@/components/editor/FeaturedImageUpload', () => ({ FeaturedImageUpload: () => null }), { virtual: true })

import Create from '../../../templates/projects/blog/templates/dashboard/(main)/posts/create/page'
import Edit from '../../../templates/projects/blog/templates/dashboard/(main)/posts/[id]/edit/page'

const fetchMock = jest.fn()
let contentChange: (html: string) => void
const cy = (name: string) => document.querySelector(`[data-cy="${name}"]`) as HTMLInputElement
const type = (name: string, value: string) => fireEvent.change(cy(name), { target: { value } })

beforeEach(() => {
  push.mockReset()
  fetchMock.mockReset()
  global.fetch = fetchMock as unknown as typeof fetch
})

describe('create', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  test('the auto-save creates the post once; Save Draft afterwards updates that post instead of creating a second one', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 201, json: async () => ({ data: { id: 'p9' } }) })
    render(<Create />)
    type('post-create-title', 'Hello World')
    await act(async () => { jest.advanceTimersByTime(30000) })
    expect(fetchMock).not.toHaveBeenCalled() // no content yet: the API would refuse it
    await act(async () => { fireEvent.change(cy('post-create-excerpt'), { target: { value: 'x' } }) })
    contentChange('<p>Body</p>')

    await act(async () => { jest.advanceTimersByTime(30000) })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][1].method).toBe('POST')

    await act(async () => { fireEvent.click(cy('post-create-save')) })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const [url, init] = fetchMock.mock.calls[1]
    expect(url).toBe('/api/v1/posts/p9')
    expect(init.method).toBe('PATCH')
    expect(push).toHaveBeenCalledWith('/dashboard/posts/p9/edit')
  })

  test('the slug follows the title until it is edited by hand, with no hyphen at either end', () => {
    render(<Create />)
    type('post-create-title', 'Hello World ')
    expect(cy('post-create-slug').value).toBe('hello-world')
    type('post-create-title', 'Hello World 2')
    expect(cy('post-create-slug').value).toBe('hello-world-2')
    type('post-create-slug', 'my-own-slug')
    type('post-create-title', 'Another title')
    expect(cy('post-create-slug').value).toBe('my-own-slug')
  })

  test('a slug that is taken says so', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 409, json: async () => ({ error: 'A record with this value already exists' }) })
    render(<Create />)
    type('post-create-title', 'Hello')
    await act(async () => { fireEvent.click(cy('post-create-save')) })
    expect(cy('post-create-error').textContent).toMatch(/slug already exists/i)
  })
})

describe('edit', () => {
  const params = Object.assign(Promise.resolve({ id: 'p1' }), { status: 'fulfilled', value: { id: 'p1' } })
  async function renderEdit(post: Record<string, unknown>) {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ data: { id: 'p1', content: '', excerpt: '', featuredImage: null, featured: false, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', ...post } }) })
    render(<Suspense fallback={null}><Edit params={params} /></Suspense>)
    await waitFor(() => expect(cy('post-edit-title')).not.toBeNull())
  }

  test('retitling a published post leaves its address alone', async () => {
    await renderEdit({ title: 'Live Post', slug: 'live-post', status: 'published', publishedAt: '2026-01-01T00:00:00Z' })
    type('post-edit-title', 'A better title')
    expect(cy('post-edit-slug').value).toBe('live-post')
  })

  test('a draft that was never published follows its title, unless the slug was edited by hand', async () => {
    await renderEdit({ title: 'My Draft', slug: 'my-draft', status: 'draft', publishedAt: null })
    type('post-edit-title', 'My Draft Again')
    expect(cy('post-edit-slug').value).toBe('my-draft-again')
  })

  test('a draft with its own slug keeps it', async () => {
    await renderEdit({ title: 'My Draft', slug: 'custom-address', status: 'draft', publishedAt: null })
    type('post-edit-title', 'Something else')
    expect(cy('post-edit-slug').value).toBe('custom-address')
  })

  test('a scheduled post is offered Publish, and publishing sets a date that has come', async () => {
    const future = new Date(Date.now() + 86400000 * 5).toISOString()
    await renderEdit({ title: 'Later', slug: 'later', status: 'scheduled', publishedAt: future })
    expect(cy('post-edit-publish')).not.toBeNull()
    fetchMock.mockClear()
    await act(async () => { fireEvent.click(cy('post-edit-publish')) })
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.status).toBe('published')
    expect(new Date(body.publishedAt).getTime()).toBeLessThanOrEqual(Date.now())
  })
})
