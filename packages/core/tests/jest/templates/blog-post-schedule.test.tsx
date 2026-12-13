/**
 * @jest-environment jsdom
 *
 * Scheduling a blog post (#717): the publish date field of the editor, in the local time zone and stored in UTC; a
 * published post whose date has not come is shown as scheduled and stays hidden until then (the core rule), in the
 * editor and in the list.
 */
import { Suspense } from 'react'
import { act, fireEvent, render, waitFor } from '@testing-library/react'

// the zone of the person writing: UTC-3 (Argentina has no daylight saving time, so the offset is the same all year)
process.env.TZ = 'America/Argentina/Buenos_Aires'

const push = jest.fn()
jest.mock('@nextsparkjs/core/contexts/TeamContext', () => ({ useTeamContext: () => ({ currentTeam: { id: 'team-1' } }) }))
jest.mock('@nextsparkjs/core/lib/permissions/hooks', () => ({ usePermissions: () => ({ canPublish: true, canDelete: true }) }))
jest.mock('@/lib/published-at', () => jest.requireActual('../../../templates/projects/blog/lib/published-at'), { virtual: true })
jest.mock('@/lib/post-taxonomy', () => jest.requireActual('./helpers/blog-taxonomy').taxonomyModule(), { virtual: true })
jest.mock('@/components/editor/TaxonomyFields', () => jest.requireActual('../../../templates/projects/blog/components/editor/TaxonomyFields'), { virtual: true })
jest.mock('@/lib/post-actions', () => jest.requireActual('../../../templates/projects/blog/lib/post-actions'), { virtual: true })
jest.mock('next-intl', () => jest.requireActual('./helpers/blog-intl').blogIntl('en'))
jest.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))
jest.mock('next/image', () => ({ __esModule: true, default: () => null }))
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }))
jest.mock('@/components/editor/WysiwygEditor', () => ({ WysiwygEditor: () => null }), { virtual: true })
jest.mock('@/components/editor/FeaturedImageUpload', () => ({ FeaturedImageUpload: () => null }), { virtual: true })
jest.mock('@nextsparkjs/core/components/ui/dropdown-menu', () => ({
  DropdownMenu: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DropdownMenuTrigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  DropdownMenuContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DropdownMenuSeparator: () => <hr />,
  DropdownMenuItem: ({ children, onClick, asChild: _asChild, ...rest }: { children: React.ReactNode; onClick?: () => void; asChild?: boolean }) => (
    <button type="button" onClick={onClick} {...rest}>{children}</button>
  ),
}))

import Create from '../../../templates/projects/blog/templates/dashboard/(main)/posts/create/page'
import Edit from '../../../templates/projects/blog/templates/dashboard/(main)/posts/[id]/edit/page'
import PostsList from '../../../templates/projects/blog/templates/dashboard/(main)/posts/page'
import { displayStatus, fromLocalInput, toLocalInput } from '../../../templates/projects/blog/lib/published-at'

const fetchMock = jest.fn()
const cy = (name: string) => document.querySelector(`[data-cy="${name}"]`) as HTMLInputElement
const type = (name: string, value: string) => fireEvent.change(cy(name), { target: { value } })
const days = (n: number) => new Date(Date.now() + n * 86400000).toISOString()

beforeEach(() => {
  push.mockReset()
  fetchMock.mockReset()
  global.fetch = fetchMock as unknown as typeof fetch
})

describe('the date as the browser field and as the API see it', () => {
  test('the field reads and writes local time; the API gets UTC', () => {
    // 10:00 in UTC-3 is 13:00 UTC
    expect(fromLocalInput('2030-01-15T10:00')).toBe('2030-01-15T13:00:00.000Z')
    expect(toLocalInput('2030-01-15T13:00:00.000Z')).toBe('2030-01-15T10:00')
    // a late evening is already the next day in UTC
    expect(fromLocalInput('2030-01-15T22:30')).toBe('2030-01-16T01:30:00.000Z')
    expect(toLocalInput('2030-01-16T01:30:00.000Z')).toBe('2030-01-15T22:30')
    expect(fromLocalInput('')).toBeNull()
    expect(toLocalInput(null)).toBe('')
  })
})

describe('displayStatus', () => {
  const now = new Date('2030-01-15T13:00:00.000Z')
  test('a published post is scheduled only while its date is after now (a date equal to now is public)', () => {
    expect(displayStatus({ status: 'published', publishedAt: '2030-01-15T13:00:00.001Z' }, now)).toBe('scheduled')
    expect(displayStatus({ status: 'published', publishedAt: '2030-01-15T13:00:00.000Z' }, now)).toBe('published')
    expect(displayStatus({ status: 'published', publishedAt: '2030-01-15T12:59:59.999Z' }, now)).toBe('published')
    expect(displayStatus({ status: 'published', publishedAt: null }, now)).toBe('published')
  })
  test('a draft stays a draft whatever its date', () => {
    expect(displayStatus({ status: 'draft', publishedAt: '2031-01-01T00:00:00.000Z' }, now)).toBe('draft')
  })
})

describe('create', () => {
  const ok = { ok: true, status: 201, json: async () => ({ data: { id: 'p9' } }) }

  test('Publish with a date that has not come sends that date as UTC, so the post stays hidden until then', async () => {
    fetchMock.mockResolvedValue(ok)
    render(<Create />)
    type('post-create-title', 'Hello')
    type('post-create-published-at', '2030-01-15T10:00')
    expect(cy('post-create-publish').textContent).toBe('Schedule')
    await act(async () => { fireEvent.click(cy('post-create-publish')) })
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.status).toBe('published')
    expect(body.publishedAt).toBe('2030-01-15T13:00:00.000Z')
  })

  test('Publish with no date goes out now', async () => {
    fetchMock.mockResolvedValue(ok)
    render(<Create />)
    type('post-create-title', 'Hello')
    expect(cy('post-create-publish').textContent).toBe('Publish')
    const before = Date.now()
    await act(async () => { fireEvent.click(cy('post-create-publish')) })
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(new Date(body.publishedAt).getTime()).toBeGreaterThanOrEqual(before)
    expect(new Date(body.publishedAt).getTime()).toBeLessThanOrEqual(Date.now())
  })

  test('Save Draft keeps the chosen date for later and says nothing is scheduled yet', async () => {
    fetchMock.mockResolvedValue(ok)
    render(<Create />)
    type('post-create-title', 'Hello')
    type('post-create-published-at', '2030-01-15T10:00')
    await act(async () => { fireEvent.click(cy('post-create-save')) })
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body).toMatchObject({ status: 'draft', publishedAt: '2030-01-15T13:00:00.000Z' })
    expect(cy('post-create-status').getAttribute('data-cy-status')).toBe('new-draft')
  })
})

describe('edit', () => {
  const params = Object.assign(Promise.resolve({ id: 'p1' }), { status: 'fulfilled', value: { id: 'p1' } })
  async function renderEdit(post: Record<string, unknown>) {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ data: { id: 'p1', content: '', excerpt: '', featuredImage: null, featured: false, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', ...post } }) })
    render(<Suspense fallback={null}><Edit params={params} /></Suspense>)
    await waitFor(() => expect(cy('post-edit-title')).not.toBeNull())
    fetchMock.mockClear()
  }

  test('a published post with a date that has not come shows as scheduled, with that date in local time, and is not viewable yet', async () => {
    await renderEdit({ title: 'Later', slug: 'later', status: 'published', publishedAt: '2030-01-15T13:00:00.000Z' })
    expect(cy('post-edit-status').getAttribute('data-cy-status')).toBe('scheduled')
    expect(cy('post-edit-status').textContent).toMatch(/^Scheduled for .*2030/)
    expect(cy('post-edit-status').textContent).toMatch(/10:00/)
    expect(cy('post-edit-published-at').value).toBe('2030-01-15T10:00')
    expect(cy('post-edit-view-live')).toBeNull()
    expect(cy('post-edit-unpublish')).not.toBeNull() // it can be taken back
  })

  test('a published post whose date has come is live: Published, with the View link', async () => {
    await renderEdit({ title: 'Live', slug: 'live', status: 'published', publishedAt: days(-1) })
    expect(cy('post-edit-status').getAttribute('data-cy-status')).toBe('published')
    expect(cy('post-edit-status').textContent).toMatch(/^Published/)
    expect(cy('post-edit-view-live')).not.toBeNull()
  })

  test('changing the date of a draft and publishing sends the new date as UTC', async () => {
    await renderEdit({ title: 'Draft', slug: 'draft', status: 'draft', publishedAt: null })
    type('post-edit-published-at', '2030-06-01T08:15')
    expect(cy('post-edit-publish').textContent).toMatch(/Schedule/)
    await act(async () => { fireEvent.click(cy('post-edit-publish')) })
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ status: 'published', publishedAt: '2030-06-01T11:15:00.000Z' })
  })

  test('clearing the date of a draft and publishing goes out now', async () => {
    await renderEdit({ title: 'Draft', slug: 'draft', status: 'draft', publishedAt: days(10) })
    type('post-edit-published-at', '')
    await act(async () => { fireEvent.click(cy('post-edit-publish')) })
    const sent = new Date(JSON.parse(fetchMock.mock.calls[0][1].body).publishedAt).getTime()
    expect(Math.abs(sent - Date.now())).toBeLessThan(5000)
  })

  test('saving a scheduled post keeps it scheduled for the same instant', async () => {
    await renderEdit({ title: 'Later', slug: 'later', status: 'published', publishedAt: '2030-01-15T13:00:00.000Z' })
    await act(async () => { fireEvent.click(cy('post-edit-save')) })
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ status: 'published', publishedAt: '2030-01-15T13:00:00.000Z' })
  })

  test('unpublishing a scheduled post makes it a draft and keeps the date', async () => {
    await renderEdit({ title: 'Later', slug: 'later', status: 'published', publishedAt: '2030-01-15T13:00:00.000Z' })
    await act(async () => { fireEvent.click(cy('post-edit-unpublish')) })
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ status: 'draft', publishedAt: '2030-01-15T13:00:00.000Z' })
  })

  test('a draft with a date that has not come still follows its title for the address (it was never public)', async () => {
    await renderEdit({ title: 'My Draft', slug: 'my-draft', status: 'draft', publishedAt: days(10) })
    type('post-edit-title', 'My Draft Again')
    expect(cy('post-edit-slug').value).toBe('my-draft-again')
  })

  test('a draft whose date has come was public once (unpublished), so its address stays', async () => {
    await renderEdit({ title: 'My Draft', slug: 'my-draft', status: 'draft', publishedAt: days(-3) })
    type('post-edit-title', 'My Draft Again')
    expect(cy('post-edit-slug').value).toBe('my-draft')
  })
})

describe('the list', () => {
  const row = (id: string, status: string, publishedAt: string | null) => ({
    id, title: `Post ${id}`, slug: `post-${id}`, excerpt: null, content: null, featuredImage: null,
    status, publishedAt, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
  })

  test('a published post with a date that has not come is a scheduled one: badge with the date, counted as scheduled, no View, filterable', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ data: [row('a', 'published', '2030-01-15T13:00:00.000Z'), row('b', 'published', days(-2)), row('c', 'draft', null)] }) })
    render(<PostsList />)
    await waitFor(() => expect(cy('posts-row-a')).not.toBeNull())
    expect(cy('posts-status-a').getAttribute('data-cy-status')).toBe('scheduled')
    expect(cy('posts-status-a').textContent).toMatch(/^Scheduled for .*2030/)
    expect(cy('posts-status-b').getAttribute('data-cy-status')).toBe('published')
    expect(cy('posts-stat-scheduled').textContent).toContain('1')
    expect(cy('posts-stat-published').textContent).toContain('1')
    expect(cy('posts-view-live-a')).toBeNull()
    expect(cy('posts-view-live-b')).not.toBeNull()
    fireEvent.click(cy('posts-stat-scheduled'))
    expect(cy('posts-row-a')).not.toBeNull()
    expect(cy('posts-row-b')).toBeNull()
  })
})
