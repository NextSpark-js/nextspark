/**
 * @jest-environment node
 *
 * `/api/posts/<id>/categories` of the blog template: who may read and replace the categories of a post, that only the
 * categories of the post's team are linked, and that the cached public pages are expired (#717).
 */
const authenticateRequest = jest.fn()
const checkPermission = jest.fn()
const queryWithRLS = jest.fn()
const mutateWithRLS = jest.fn()
const revalidateTag = jest.fn()
jest.mock('@nextsparkjs/core/lib/api/auth/dual-auth', () => ({
  authenticateRequest: (...a: unknown[]) => authenticateRequest(...a),
  createAuthFailureResponse: () => new Response(JSON.stringify({ success: false }), { status: 401 }),
}))
jest.mock('@nextsparkjs/core/lib/permissions/check', () => ({ checkPermission: (...a: unknown[]) => checkPermission(...a) }))
jest.mock('@nextsparkjs/core/lib/db', () => ({ queryWithRLS: (...a: unknown[]) => queryWithRLS(...a), mutateWithRLS: (...a: unknown[]) => mutateWithRLS(...a) }))
jest.mock('@nextsparkjs/core/lib/cache/revalidate-tag', () => ({ revalidateTag: (...a: unknown[]) => revalidateTag(...a) }))
jest.mock('@nextsparkjs/core/lib/api/rate-limit', () => ({ withRateLimitTier: (handler: unknown) => handler }))
jest.mock('@nextsparkjs/core/lib/api/cors-response', () => ({ corsPreflight: () => null }))

import { NextRequest } from 'next/server'
import { GET, PUT } from '../../../templates/projects/blog/routes/posts/[id]/categories/route'

const ctx = { params: Promise.resolve({ id: 'post-1' }) }
const req = (method: string, body?: unknown, headers: Record<string, string> = { 'x-team-id': 'team-1' }) =>
  new NextRequest('http://localhost/api/posts/post-1/categories', { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })

beforeEach(() => {
  for (const m of [authenticateRequest, checkPermission, queryWithRLS, mutateWithRLS, revalidateTag]) m.mockReset()
  authenticateRequest.mockResolvedValue({ success: true, user: { id: 'user-1' } })
  checkPermission.mockResolvedValue(true)
  // 1st read: the post is in the team; 2nd: the categories it has now
  queryWithRLS.mockImplementation(async (sql: string) => (sql.includes('FROM posts') ? [{ '?column?': 1 }] : [{ categoryId: 'c1' }, { categoryId: 'c2' }]))
  mutateWithRLS.mockResolvedValue({ rows: [], rowCount: 2 })
})

describe('the post of the team', () => {
  test.each([['GET', () => GET(req('GET'), ctx)], ['PUT', () => PUT(req('PUT', { categoryIds: ['c1'] }), ctx)]])('%s looks the post up by its id and the team in SQL, not only through RLS', async (_name, call) => {
    await call()
    const [sql, params] = queryWithRLS.mock.calls[0]
    expect(sql).toMatch(/FROM posts WHERE id = \$1 AND "teamId" = \$2/)
    expect(params).toEqual(['post-1', 'team-1'])
  })
})

describe('GET', () => {
  test('answers the ids of the categories of a post of the team, for posts.read', async () => {
    const res = await GET(req('GET'), ctx)
    expect(res.status).toBe(200)
    expect((await res.json()).data).toEqual(['c1', 'c2'])
    expect(checkPermission).toHaveBeenCalledWith('user-1', 'team-1', 'posts.read')
  })

  test('refuses without a session, without a team and without the permission', async () => {
    authenticateRequest.mockResolvedValueOnce({ success: false })
    expect((await GET(req('GET'), ctx)).status).toBe(401)
    expect((await GET(req('GET', undefined, {}), ctx)).status).toBe(400)
    checkPermission.mockResolvedValueOnce(false)
    expect((await GET(req('GET'), ctx)).status).toBe(403)
  })

  test('a post that is not of the team is not found', async () => {
    queryWithRLS.mockResolvedValueOnce([])
    expect((await GET(req('GET'), ctx)).status).toBe(404)
  })
})

describe('PUT', () => {
  test('replaces the categories in one statement scoped to the team and expires the cached public pages', async () => {
    const res = await PUT(req('PUT', { categoryIds: ['c1', 'c2'] }), ctx)
    expect(res.status).toBe(200)
    expect(checkPermission).toHaveBeenCalledWith('user-1', 'team-1', 'posts.update')
    expect(mutateWithRLS).toHaveBeenCalledTimes(1)
    const [sql, params, userId] = mutateWithRLS.mock.calls[0]
    expect(params).toEqual(['post-1', ['c1', 'c2'], 'team-1'])
    expect(userId).toBe('user-1')
    expect(sql).toMatch(/DELETE FROM post_categories WHERE "postId" = \$1 AND NOT \("categoryId" = ANY\(\$2::text\[\]\)\)/)
    expect(sql).toMatch(/c\."teamId" = \$3/)
    expect(revalidateTag).toHaveBeenCalledWith('entity:posts')
    expect((await res.json()).data).toEqual(['c1', 'c2'])
  })

  test('an empty list removes every category', async () => {
    expect((await PUT(req('PUT', { categoryIds: [] }), ctx)).status).toBe(200)
    expect(mutateWithRLS.mock.calls[0][1]).toEqual(['post-1', [], 'team-1'])
  })

  test.each([[{}], [{ categoryIds: 'c1' }], [{ categoryIds: [1] }], [{ categoryIds: [''] }], [{ categoryIds: Array.from({ length: 21 }, (_, i) => `c${i}`) }]])('refuses %j', async body => {
    expect((await PUT(req('PUT', body), ctx)).status).toBe(400)
    expect(mutateWithRLS).not.toHaveBeenCalled()
  })

  test('writes nothing for a user without posts.update, without a team, or for a post of another team', async () => {
    checkPermission.mockResolvedValueOnce(false)
    expect((await PUT(req('PUT', { categoryIds: ['c1'] }), ctx)).status).toBe(403)
    expect((await PUT(req('PUT', { categoryIds: ['c1'] }, {}), ctx)).status).toBe(400)
    queryWithRLS.mockResolvedValueOnce([])
    expect((await PUT(req('PUT', { categoryIds: ['c1'] }), ctx)).status).toBe(404)
    expect(mutateWithRLS).not.toHaveBeenCalled()
    expect(revalidateTag).not.toHaveBeenCalled()
  })
})
