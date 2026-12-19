/**
 * With no connection a write fails at once and every screen shows one text, the translated "offline" one, not the
 * browser's own ("Failed to fetch", "Load failed"): through the query provider's mutation cache, and through
 * hookErrorMessage for what does not go through a mutation (the entity client).
 */
import { render, waitFor } from '@testing-library/react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { QueryProvider } from '@/core/providers/query-provider'
import { clearQueryCaches } from '@/core/lib/auth/query-caches'
import { hookError } from '@/core/hooks/hook-error'
import { hookErrorMessage } from '@/core/hooks/hook-error-message'

jest.mock('next-intl', () => ({
  useTranslations: () => (key: string) => (key === 'offline' ? 'No internet connection.' : key),
}))
jest.mock('sonner', () => ({ toast: { info: jest.fn(), error: jest.fn() } }))

const online = jest.spyOn(window.navigator, 'onLine', 'get')
const t = Object.assign((key: string) => key, { has: (key: string) => !key.endsWith('undefined') })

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

describe('a write with no connection', () => {
  it('fails at once with the translated text: the mutation is not paused', async () => {
    online.mockReturnValue(false)
    const error = await failWith(new TypeError('Failed to fetch'))
    expect(error.message).toBe('No internet connection.')
  })

  it('does not wait for the connection: mutations run in "always" mode', () => {
    let mode: unknown
    function Probe() {
      mode = useQueryClient().getDefaultOptions().mutations?.networkMode
      return null
    }
    render(<QueryProvider><Probe /></QueryProvider>)
    expect(mode).toBe('always')
  })

  it('does not depend on the browser\'s text', async () => {
    online.mockReturnValue(false)
    expect((await failWith(new TypeError('Load failed'))).message).toBe('No internet connection.')
  })

  it('leaves the error alone when the browser is online (a server that is down, a bug)', async () => {
    expect((await failWith(new TypeError('Failed to fetch'))).message).toBe('Failed to fetch')
  })

  it('leaves the answer of the server alone', async () => {
    online.mockReturnValue(false)
    const error = await failWith(new Error('Forbidden'))
    expect(error.message).toBe('Forbidden')
  })
})

describe('hookErrorMessage with no connection', () => {
  beforeEach(() => { online.mockReturnValue(false) })
  // the provider has set the text by now
  beforeEach(() => { render(<QueryProvider>{null}</QueryProvider>) })

  it('shows the offline text for the TypeError of a fetch', () => {
    expect(hookErrorMessage(new TypeError('Failed to fetch'), t)).toBe('No internet connection.')
  })

  it('shows it for a hook error too, over the text of its code', () => {
    expect(hookErrorMessage(hookError('TEAM_INVITATION_ACCEPT_FAILED', 'Failed to accept invitation'), t)).toBe('No internet connection.')
  })

  it('shows the usual text once online', () => {
    online.mockReturnValue(true)
    expect(hookErrorMessage(hookError('TEAM_INVITATION_ACCEPT_FAILED', 'Failed to accept invitation'), t)).toBe('errors.TEAM_INVITATION_ACCEPT_FAILED')
    expect(hookErrorMessage(new TypeError('Failed to fetch'), t)).toBe('Failed to fetch')
  })
})
