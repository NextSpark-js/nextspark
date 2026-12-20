/**
 * @jest-environment jsdom
 *
 * The blog's posts list: the bulk actions (publish, unpublish, delete) send one request per selected post, say how many
 * were accepted and why the others were not, ask before deleting, and follow the permissions of the user (#717).
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

let mockPerms = { canPublish: true, canDelete: true }
jest.mock('@nextsparkjs/core/contexts/TeamContext', () => ({ useTeamContext: () => ({ currentTeam: { id: 'team-1' } }) }))
jest.mock('@nextsparkjs/core/lib/permissions/hooks', () => ({ usePermissions: () => mockPerms }))
jest.mock('@/lib/published-at', () => jest.requireActual('../../../templates/projects/blog/lib/published-at'), { virtual: true })
jest.mock('@/lib/post-actions', () => jest.requireActual('../../../templates/projects/blog/lib/post-actions'), { virtual: true })
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }))
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }))
jest.mock('next/image', () => ({ __esModule: true, default: () => null }))
// the dropdown opens on a pointer event Radix does not get from jsdom: its items are rendered where they are
jest.mock('@nextsparkjs/core/components/ui/dropdown-menu', () => ({
  DropdownMenu: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DropdownMenuTrigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  DropdownMenuContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DropdownMenuSeparator: () => <hr />,
  DropdownMenuItem: ({ children, onClick, asChild: _asChild, ...rest }: { children: React.ReactNode; onClick?: () => void; asChild?: boolean }) => (
    <button type="button" onClick={onClick} {...rest}>{children}</button>
  ),
}))
// the template's own catalog
jest.mock('next-intl', () => jest.requireActual('./helpers/blog-intl').blogIntl('en'))

import PostsList from '../../../templates/projects/blog/templates/dashboard/(main)/posts/page'

const now = new Date().toISOString()
const post = (id: string, status: string, extra: Record<string, unknown> = {}) => ({
  id, title: `Post ${id}`, slug: `post-${id}`, excerpt: null, content: null, featuredImage: null,
  status, publishedAt: status === 'published' ? '2026-01-01T00:00:00.000Z' : null, createdAt: now, updatedAt: now, ...extra,
})

const fetchMock = jest.fn()
let stored: ReturnType<typeof post>[]
/** The API of the test: lists `stored`, applies PATCH and DELETE to it, and refuses the ids in `refuse` with a 403. */
let refuse: string[]

beforeEach(() => {
  mockPerms = { canPublish: true, canDelete: true }
  refuse = []
  stored = [post('a', 'draft'), post('b', 'draft'), post('c', 'published')]
  fetchMock.mockReset().mockImplementation(async (url: string, init?: { method?: string; body?: string }) => {
    const method = init?.method ?? 'GET'
    const id = String(url).split('/api/v1/posts/')[1]
    if (method === 'GET') return { ok: true, status: 200, json: async () => ({ data: stored }) }
    if (refuse.includes(id)) return { ok: false, status: 403, statusText: 'Forbidden', json: async () => ({ error: 'You cannot change this post' }) }
    if (method === 'DELETE') stored = stored.filter(p => p.id !== id)
    else stored = stored.map(p => (p.id === id ? { ...p, ...JSON.parse(init!.body!) } : p))
    return { ok: true, status: 200, json: async () => ({ data: {} }) }
  })
  global.fetch = fetchMock as unknown as typeof fetch
})

const writes = () => fetchMock.mock.calls.filter(([, init]) => init?.method && init.method !== 'GET')
const cy = (name: string) => document.querySelector(`[data-cy="${name}"]`) as HTMLElement
const select = (...ids: string[]) => ids.forEach(id => fireEvent.click(cy(`posts-select-${id}`)))

async function renderList() {
  render(<PostsList />)
  await waitFor(() => expect(cy('posts-row-a')).not.toBeNull())
}

describe('bulk actions', () => {
  test('publish sends one PATCH per selected post that is not published, with the team, and says how many', async () => {
    await renderList()
    select('a', 'b', 'c')
    await act(async () => { fireEvent.click(cy('posts-bulk-publish')) })

    await waitFor(() => expect(cy('posts-notice')?.textContent).toContain('2 posts published'))
    const sent = writes()
    expect(sent.map(([url]) => url)).toEqual(['/api/v1/posts/a', '/api/v1/posts/b'])
    for (const [, init] of sent) {
      expect(init.method).toBe('PATCH')
      expect(init.headers['x-team-id']).toBe('team-1')
      expect(JSON.parse(init.body).status).toBe('published')
      expect(JSON.parse(init.body).publishedAt).toBeTruthy()
    }
    // the list was read again and shows the new state; nothing is left selected
    expect(cy('posts-status-a').getAttribute('data-cy-status')).toBe('published')
    expect(screen.queryByText(/selected/)).toBeNull()
  })

  test('publishing drafts that keep a date that has not come says they are scheduled, not published', async () => {
    const later = new Date(Date.now() + 2 * 86400000).toISOString()
    stored = [post('a', 'draft'), post('b', 'draft', { publishedAt: later }), post('d', 'draft', { publishedAt: later })]
    await renderList()
    select('a', 'b', 'd')
    await act(async () => { fireEvent.click(cy('posts-bulk-publish')) })

    await waitFor(() => expect(cy('posts-notice')?.textContent).toContain('scheduled'))
    expect(cy('posts-notice').textContent).toBe('1 post published, 2 posts scheduledDismiss')
    expect(JSON.parse(writes()[1][1].body).publishedAt).toBe(later)
  })

  test('publishing only drafts with a future date says only "scheduled"', async () => {
    stored = [post('a', 'draft', { publishedAt: new Date(Date.now() + 86400000).toISOString() })]
    await renderList()
    select('a')
    await act(async () => { fireEvent.click(cy('posts-bulk-publish')) })
    await waitFor(() => expect(cy('posts-notice')?.textContent).toBe('1 post scheduledDismiss'))
  })

  test('unpublish sends a draft, keeping its publication date, for the published posts only', async () => {
    await renderList()
    select('a', 'c')
    await act(async () => { fireEvent.click(cy('posts-bulk-unpublish')) })

    await waitFor(() => expect(cy('posts-notice')?.textContent).toContain('1 post unpublished'))
    expect(writes()).toHaveLength(1)
    expect(JSON.parse(writes()[0][1].body)).toEqual({ status: 'draft' })
  })

  test('a post the API refuses does not stop the others, is named in the result and stays selected', async () => {
    refuse = ['b']
    stored = [post('a', 'draft'), post('b', 'draft'), post('d', 'draft')]
    await renderList()
    select('a', 'b', 'd')
    await act(async () => { fireEvent.click(cy('posts-bulk-publish')) })

    await waitFor(() => expect(cy('posts-notice')).not.toBeNull())
    expect(writes().map(([url]) => url)).toEqual(['/api/v1/posts/a', '/api/v1/posts/b', '/api/v1/posts/d'])
    const notice = cy('posts-notice')
    expect(notice.getAttribute('data-cy-kind')).toBe('error')
    expect(notice.textContent).toContain('2 posts published')
    expect(notice.textContent).toContain('1 post could not be changed: You cannot change this post')
    expect(cy('posts-bulk-actions').textContent).toContain('1 selected')
    expect(stored.map(p => p.status)).toEqual(['published', 'draft', 'published'])
  })

  test('delete asks first: cancelling sends nothing, confirming deletes every selected post', async () => {
    await renderList()
    select('a', 'b')
    fireEvent.click(cy('posts-bulk-delete'))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/delete the 2 selected posts/i)).not.toBeNull()
    expect(writes()).toHaveLength(0)

    fireEvent.click(cy('posts-delete-cancel'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(writes()).toHaveLength(0)

    fireEvent.click(cy('posts-bulk-delete'))
    await screen.findByRole('dialog')
    await act(async () => { fireEvent.click(cy('posts-delete-confirm')) })
    await waitFor(() => expect(cy('posts-notice')?.textContent).toContain('2 posts deleted'))
    expect(writes().map(([url, init]) => `${init.method} ${url}`)).toEqual(['DELETE /api/v1/posts/a', 'DELETE /api/v1/posts/b'])
    expect(cy('posts-row-a')).toBeNull()
    expect(cy('posts-row-c')).not.toBeNull()
  })

  test('a single post is published with the same rule and says so', async () => {
    await renderList()
    await act(async () => { fireEvent.click(cy('posts-publish-a')) })
    await waitFor(() => expect(cy('posts-notice')?.textContent).toContain('1 post published'))
    expect(writes()).toHaveLength(1)
  })
})

describe('the selection and what is visible', () => {
  test('a bulk action leaves out the selected posts a filter hides, and the counter matches', async () => {
    await renderList()
    select('a', 'b', 'c') // a, b drafts; c published
    expect(cy('posts-bulk-actions').textContent).toContain('3 selected')
    fireEvent.click(cy('posts-stat-draft'))
    expect(cy('posts-row-c')).toBeNull()
    expect(cy('posts-bulk-actions').textContent).toContain('2 selected')
    fireEvent.click(cy('posts-bulk-delete'))
    await screen.findByRole('dialog')
    await act(async () => { fireEvent.click(cy('posts-delete-confirm')) })
    await waitFor(() => expect(cy('posts-notice')?.textContent).toContain('2 posts deleted'))
    expect(writes().map(([url]) => url)).toEqual(['/api/v1/posts/a', '/api/v1/posts/b'])
    expect(stored.map(p => p.id)).toEqual(['c'])
  })

  test('an action on one row keeps the rest of the selection', async () => {
    await renderList()
    select('a', 'b')
    await act(async () => { fireEvent.click(cy('posts-publish-a')) })
    await waitFor(() => expect(cy('posts-notice')?.textContent).toContain('1 post published'))
    expect(cy('posts-bulk-actions').textContent).toContain('1 selected') // b is still selected
  })

  test('a date that has not come is shown as a date, not as a negative age', async () => {
    const future = new Date(Date.now() + 5 * 86400000)
    stored = [post('a', 'published', { publishedAt: future.toISOString() })]
    await renderList()
    const expected = future.toLocaleDateString('en', { month: 'short', day: 'numeric', year: future.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined })
    const cell = cy('posts-row-a').querySelectorAll('td')[3]
    expect(cell.textContent).toBe(expected)
    expect(cy('posts-row-a').textContent).not.toMatch(/-\d|ago/)
  })
})

describe('permissions', () => {
  test('a user who cannot delete has no delete action, single or bulk', async () => {
    mockPerms = { canPublish: true, canDelete: false }
    await renderList()
    select('a')
    expect(cy('posts-bulk-publish')).not.toBeNull()
    expect(cy('posts-bulk-delete')).toBeNull()
    expect(cy('posts-delete-a')).toBeNull()
  })

  test('a user who cannot publish has no publish or unpublish action, single or bulk', async () => {
    mockPerms = { canPublish: false, canDelete: true }
    await renderList()
    select('a')
    expect(cy('posts-bulk-publish')).toBeNull()
    expect(cy('posts-bulk-unpublish')).toBeNull()
    expect(cy('posts-publish-a')).toBeNull()
    expect(cy('posts-unpublish-c')).toBeNull()
    expect(cy('posts-bulk-delete')).not.toBeNull()
  })

  test('a user who can do neither does not get the selection', async () => {
    mockPerms = { canPublish: false, canDelete: false }
    await renderList()
    expect(cy('posts-select-a')).toBeNull()
    expect(cy('posts-select-all')).toBeNull()
  })
})
