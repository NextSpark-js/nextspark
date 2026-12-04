/**
 * @jest-environment jsdom
 *
 * #655 - a dashboard load reads the session once: the plain read of the session store, a few hundred milliseconds after
 * the app-open read that bypasses the cookie cache, gets that answer.
 */
import { sessionFetch, SESSION_READ_REUSE_MS } from '@/core/lib/auth/session-fetch'

const URL_PLAIN = 'http://localhost/api/auth/get-session'
const URL_BYPASS = `${URL_PLAIN}?disableCookieCache=true`
const answer = (user: string) => new Response(JSON.stringify({ user: { id: user } }), { status: 200, headers: { 'content-type': 'application/json' } })
const calls = () => (global.fetch as jest.Mock).mock.calls.map(([url, init]) => `${init?.method ?? 'GET'} ${url}`)

let n: number
beforeEach(() => {
  jest.useFakeTimers({ now: 1_000_000 })
  n = 0
  global.fetch = jest.fn(async () => answer(`u${++n}`)) as unknown as typeof fetch
  // forgets what an earlier test left: any other call of the auth client does
  void sessionFetch('http://localhost/api/auth/sign-out', { method: 'POST' })
  ;(global.fetch as jest.Mock).mockClear()
  n = 0
})
afterEach(() => jest.useRealTimers())

test('a plain read after the bypassing one is answered with it, and both callers can read it', async () => {
  const bypass = await sessionFetch(URL_BYPASS)
  jest.advanceTimersByTime(300)
  const plain = await sessionFetch(URL_PLAIN)
  expect(calls()).toEqual([`GET ${URL_BYPASS}`])
  expect((await bypass.json()).user.id).toBe('u1')
  expect((await plain.json()).user.id).toBe('u1')
})

test('a plain read long after is a request of its own', async () => {
  await sessionFetch(URL_BYPASS)
  jest.advanceTimersByTime(SESSION_READ_REUSE_MS + 1)
  expect((await (await sessionFetch(URL_PLAIN)).json()).user.id).toBe('u2')
  expect(calls()).toHaveLength(2)
})

test('a sign-out, sign-in or update between them makes the next read a request of its own', async () => {
  await sessionFetch(URL_BYPASS)
  await sessionFetch('http://localhost/api/auth/sign-out', { method: 'POST' })
  expect((await (await sessionFetch(URL_PLAIN)).json()).user.id).toBe('u3')
  expect(calls()).toEqual([`GET ${URL_BYPASS}`, 'POST http://localhost/api/auth/sign-out', `GET ${URL_PLAIN}`])
})

test('a plain read with no bypassing read before it, and a bypassing read after a plain one, are requests', async () => {
  await sessionFetch(URL_PLAIN)
  await sessionFetch(URL_PLAIN)
  await sessionFetch(URL_BYPASS)
  expect(calls()).toHaveLength(3)
})

test('an answer that failed is not reused', async () => {
  global.fetch = jest.fn()
    .mockResolvedValueOnce(new Response('{}', { status: 500 }))
    .mockResolvedValue(answer('u9')) as unknown as typeof fetch
  await sessionFetch(URL_BYPASS)
  await Promise.resolve()
  expect((await (await sessionFetch(URL_PLAIN)).json()).user.id).toBe('u9')
})

test('other requests of the client pass through untouched', async () => {
  await sessionFetch('http://localhost/api/auth/sign-in/email', { method: 'POST', body: '{}' })
  await sessionFetch('http://localhost/api/auth/list-sessions')
  expect(calls()).toEqual(['POST http://localhost/api/auth/sign-in/email', 'GET http://localhost/api/auth/list-sessions'])
})
