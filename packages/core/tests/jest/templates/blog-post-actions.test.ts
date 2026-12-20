/**
 * What the blog's posts list sends for publish, unpublish and delete: the request of each action, which posts of a
 * selection an action changes, and that a refusal or a network error on one post does not stop the rest (#717).
 */
import { postsFor, publishedAtFor, requestFor, runPostAction, type ActionPost } from '../../../templates/projects/blog/lib/post-actions'

const NOW = new Date('2026-06-10T12:00:00.000Z')
const post = (id: string, status: string, publishedAt: string | null = null): ActionPost => ({ id, status, publishedAt })

describe('publishedAtFor', () => {
  test('keeps the date the post has, past or future (a future one stays scheduled), else uses now', () => {
    expect(publishedAtFor({ publishedAt: '2026-01-02T00:00:00.000Z' }, NOW)).toBe('2026-01-02T00:00:00.000Z')
    expect(publishedAtFor({ publishedAt: null }, NOW)).toBe(NOW.toISOString())
    expect(publishedAtFor({ publishedAt: '2026-07-01T00:00:00.000Z' }, NOW)).toBe('2026-07-01T00:00:00.000Z')
    expect(publishedAtFor({ publishedAt: 'not a date' }, NOW)).toBe(NOW.toISOString())
  })
})

describe('postsFor', () => {
  const selection = [post('a', 'draft'), post('b', 'published'), post('c', 'scheduled')]
  test('publish skips what is published, unpublish skips what is not, delete takes all', () => {
    expect(postsFor('publish', selection).map(p => p.id)).toEqual(['a', 'c'])
    expect(postsFor('unpublish', selection).map(p => p.id)).toEqual(['b'])
    expect(postsFor('delete', selection).map(p => p.id)).toEqual(['a', 'b', 'c'])
  })
})

describe('requestFor', () => {
  test('unpublish makes a draft and keeps the publication date; delete has no body', () => {
    expect(requestFor('unpublish', post('b', 'published', '2026-01-02T00:00:00.000Z'))).toEqual({
      method: 'PATCH',
      body: JSON.stringify({ status: 'draft' }),
    })
    expect(requestFor('delete', post('a', 'draft'))).toEqual({ method: 'DELETE' })
  })
  test('publish sends a status published and a date', () => {
    const request = requestFor('publish', post('a', 'draft'))
    expect(request.method).toBe('PATCH')
    const body = JSON.parse(request.body!)
    expect(body.status).toBe('published')
    expect(Number.isNaN(new Date(body.publishedAt).getTime())).toBe(false)
  })
})

describe('runPostAction', () => {
  const response = (ok: boolean, status: number, body: unknown, statusText = '') =>
    ({ ok, status, statusText, json: async () => body }) as unknown as Response

  test('sends in order, keeps going after a refusal or a network error, and keeps the message of each', async () => {
    const sent: string[] = []
    const outcome = await runPostAction('delete', [post('a', 'draft'), post('b', 'draft'), post('c', 'draft'), post('d', 'draft')], async post => {
      sent.push(post.id)
      if (post.id === 'b') return response(false, 403, { error: 'Not allowed' })
      if (post.id === 'c') throw new Error('network down')
      if (post.id === 'd') return { ok: false, status: 502, statusText: 'Bad Gateway', json: async () => { throw new SyntaxError('not json') } } as unknown as Response
      return response(true, 200, {})
    })
    expect(sent).toEqual(['a', 'b', 'c', 'd'])
    expect(outcome).toEqual({
      done: ['a'],
      failed: [
        { id: 'b', error: 'Not allowed' },
        { id: 'c', error: 'network down' },
        { id: 'd', error: '502 Bad Gateway' },
      ],
    })
  })
})
