/**
 * A request that gets no answer fails at once and every screen shows one translated text, never the browser's own:
 * "offline" when the browser is offline, "unreachable" when it is online but the server does not answer. The error is
 * recognised by the fixed text each browser gives its `TypeError` (read on purpose, anchored): a `TypeError` of the
 * code itself shows as it is.
 */
import { render, waitFor } from '@testing-library/react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { QueryProvider } from '@/core/providers/query-provider'
import { clearQueryCaches } from '@/core/lib/auth/query-caches'
import { hookError } from '@/core/hooks/hook-error'
import { hookErrorMessage } from '@/core/hooks/hook-error-message'
import { networkText } from '@/core/lib/api/offline'

const TEXTS: Record<string, string> = { offline: 'No internet connection.', unreachable: 'Server not reachable.' }
jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => TEXTS[key] ?? key }))
jest.mock('sonner', () => ({ toast: { info: jest.fn(), error: jest.fn() } }))

const online = jest.spyOn(window.navigator, 'onLine', 'get')
const t = Object.assign((key: string) => key, { has: (key: string) => !key.endsWith('undefined') })
// What each browser rejects with when there is no answer (measured with Playwright: Chromium 153, WebKit 26.6; Firefox's
// is the one it documents)
const BROWSER_TEXTS = ['Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.']
// TypeErrors of the code, or of a request that was never made: Chromium, WebKit
const CODE_BUGS = [
  "Cannot read properties of undefined (reading 'fetch')",
  "Failed to execute 'fetch' on 'Window': Failed to parse URL from http://",
  'URL is not valid or contains user credentials.',
  "undefined is not an object (evaluating 'undefined.fetch')",
  'Failed to fetch dynamically imported module: https://x/y.js',
  'Failed to fetch data',
]

/** What a screen reads after a failed write: the error of the mutation. */
async function failWith(error: Error) {
  let result: { error: Error | null; mutate: () => void } | undefined
  function Probe() {
    const m = useMutation({ mutationFn: () => Promise.reject(error) })
    result = { error: m.error, mutate: m.mutate }
    return null
  }
  render(<QueryProvider><Probe /></QueryProvider>)
  result!.mutate()
  await waitFor(() => expect(result!.error).toBeTruthy())
  return result!.error!
}

beforeEach(() => {
  clearQueryCaches()
  online.mockReturnValue(true)
})

describe('a write that gets no answer', () => {
  it('does not wait for the connection: mutations run in "always" mode', () => {
    let mode: unknown
    function Probe() { mode = useQueryClient().getDefaultOptions().mutations?.networkMode; return null }
    render(<QueryProvider><Probe /></QueryProvider>)
    expect(mode).toBe('always')
  })

  it.each(BROWSER_TEXTS)('says offline when the browser is offline (%s)', async text => {
    online.mockReturnValue(false)
    expect((await failWith(new TypeError(text))).message).toBe(TEXTS.offline)
  })

  it.each(BROWSER_TEXTS)('says the server did not answer when the browser is online (%s)', async text => {
    expect((await failWith(new TypeError(text))).message).toBe(TEXTS.unreachable)
  })

  it.each(CODE_BUGS)('leaves a TypeError of the code alone, online or offline (%s)', async text => {
    expect((await failWith(new TypeError(text))).message).toBe(text)
    online.mockReturnValue(false)
    expect((await failWith(new TypeError(text))).message).toBe(text)
  })

  it('leaves an Error with the same text alone: only a TypeError is a request without answer', async () => {
    expect((await failWith(new Error('Failed to fetch'))).message).toBe('Failed to fetch')
  })

  it('leaves the answer of the server alone (a 500, a 403, a validation)', async () => {
    online.mockReturnValue(false)
    expect((await failWith(new Error('Server said 500'))).message).toBe('Server said 500')
  })
})

describe('hookErrorMessage', () => {
  beforeEach(() => { render(<QueryProvider>{null}</QueryProvider>) }) // the provider sets the texts

  it('translates a fetch rejection read straight from fetch (the entity client)', () => {
    const rejection = new TypeError('Failed to fetch')
    expect(hookErrorMessage(rejection, t)).toBe(TEXTS.unreachable)
    online.mockReturnValue(false)
    expect(hookErrorMessage(rejection, t)).toBe(TEXTS.offline)
  })

  it('translates a hook error that keeps the rejection as its cause, over the text of its code', () => {
    const cause = new TypeError('Load failed')
    expect(hookErrorMessage(hookError('TEAM_INVITATION_ACCEPT_FAILED', 'Failed to accept invitation', { cause }), t)).toBe(TEXTS.unreachable)
    expect(hookErrorMessage(hookError('TEAM_INVITATION_ACCEPT_FAILED', 'Failed to accept invitation', { cause: new TypeError('bug') }), t)).toBe('errors.TEAM_INVITATION_ACCEPT_FAILED')
  })

  it('does not translate a TypeError of the code, nor a hook error from an answer', () => {
    online.mockReturnValue(false)
    expect(hookErrorMessage(new TypeError('x is not a function'), t)).toBe('x is not a function')
    expect(hookErrorMessage(hookError('TEAM_INVITATION_ACCEPT_FAILED', 'Failed to accept invitation', { status: 500 }), t)).toBe('errors.TEAM_INVITATION_ACCEPT_FAILED')
  })

  it('shows the text once when the mutation cache has already put it in the error', async () => {
    const plain = await failWith(new TypeError('Failed to fetch')) // the cache replaced its message
    expect(plain.message).toBe(TEXTS.unreachable)
    expect(hookErrorMessage(plain, t)).toBe(TEXTS.unreachable)
    online.mockReturnValue(false) // and a screen that reads it after the connection changed still shows that text
    expect(hookErrorMessage(plain, t)).toBe(TEXTS.unreachable)
    // a hook error keeps its cause, which the cache does not touch: the text is the same, never the catalog's generic one
    const wrapped = hookError('TEAM_INVITATION_ACCEPT_FAILED', 'Failed to accept invitation', { cause: new TypeError('Load failed') })
    const afterCache = await failWith(wrapped)
    expect(hookErrorMessage(afterCache, t)).toBe(TEXTS.offline)
    expect(afterCache.message).toBe(TEXTS.offline)
    expect(networkText(afterCache)).toBe(TEXTS.offline)
  })
})
