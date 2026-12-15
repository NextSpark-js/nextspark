/**
 * A read that fails while `next build` prerenders a page leaves the page for its first request (#724): one warning, then
 * `connection()`; at request time an error is still an error.
 */
const connection = jest.fn()
const cacheLife = jest.fn()
jest.mock('next/cache', () => ({ cacheLife: (...a: unknown[]) => cacheLife(...a) }))
jest.mock('next/server', () => ({ connection: () => connection() }))

import { DEFERRED_READ_WARNING, deferWhileBuilding, describeReadError, readOrDefer, warnDeferredRead } from '../../../src/lib/build-phase-read'

const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
const phase = process.env.NEXT_PHASE
afterAll(() => { process.env.NEXT_PHASE = phase })
beforeEach(() => { jest.clearAllMocks(); connection.mockResolvedValue(undefined) })

describe('while building', () => {
  beforeEach(() => { process.env.NEXT_PHASE = 'phase-production-build' })

  it('returns what the read returns, without a warning or connection()', async () => {
    await expect(readOrDefer('/blog', async () => ({ data: [] }))).resolves.toEqual({ data: [] })
    expect(connection).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
  })

  it('a thrown read warns once, naming the route and the cause, and hands the page to the request', async () => {
    const failing = async () => { throw new Error('connect ECONNREFUSED 127.0.0.1:5432') }
    await expect(readOrDefer('/blog', failing)).rejects.toThrow('ECONNREFUSED')
    await expect(readOrDefer('/blog', failing)).rejects.toThrow('ECONNREFUSED')
    expect(connection).toHaveBeenCalledTimes(2)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0][0]).toMatch(/\[build\] \/blog: .*ECONNREFUSED.*on request/)
  })

  it('a refused read (null) is deferred too, never baked as a failed page', async () => {
    await expect(readOrDefer('/posts', async () => null)).rejects.toThrow('refused')
    expect(connection).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('does not warn about the rejection Next.js repeats when the prerender ends', () => {
    warnDeferredRead('/z', new Error('During prerendering, dynamic "use cache" rejects when the prerender is complete. Typically'))
    expect(warn).not.toHaveBeenCalled()
  })

  it('warnDeferredRead prints one line per route and cause', () => {
    warnDeferredRead('/x', new Error('a')); warnDeferredRead('/x', new Error('a')); warnDeferredRead('/y', new Error('a'))
    expect(warn).toHaveBeenCalledTimes(2)
  })
})

it('the warning carries the text CI looks for', async () => {
  process.env.NEXT_PHASE = 'phase-production-build'
  await expect(readOrDefer('/w', async () => { throw new Error('x') })).rejects.toThrow()
  expect(String(warn.mock.calls.at(-1)?.[0])).toContain(DEFERRED_READ_WARNING)
})

describe('at request time', () => {
  beforeEach(() => { process.env.NEXT_PHASE = 'phase-production-server' })

  it('an error is still an error: no warning, no connection()', async () => {
    await expect(readOrDefer('/blog', async () => { throw new Error('boom') })).rejects.toThrow('boom')
    expect(connection).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
  })

  it('null is returned for the page to show', async () => {
    await expect(readOrDefer('/blog', async () => null)).resolves.toBeNull()
    expect(connection).not.toHaveBeenCalled()
  })
})

describe('a cached read that fails (a throw inside `use cache` fails the build)', () => {
  it('while building it answers a marker that expires at once, and readOrDefer hands the page to the request', async () => {
    process.env.NEXT_PHASE = 'phase-production-build'
    const marker = deferWhileBuilding(new Error('relation "posts" does not exist'))
    expect(marker).toEqual({ deferredRead: 'relation "posts" does not exist' })
    expect(cacheLife).toHaveBeenCalledWith({ stale: 0, revalidate: 0, expire: 0 })
    await expect(readOrDefer('/blog', async () => marker)).rejects.toThrow('does not exist')
    expect(connection).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls.some(([line]) => String(line).includes('/blog') && String(line).includes('does not exist'))).toBe(true)
  })

  it('at request time it rethrows and caches nothing special', () => {
    process.env.NEXT_PHASE = 'phase-production-server'
    expect(() => deferWhileBuilding(new Error('down'))).toThrow('down')
    expect(cacheLife).not.toHaveBeenCalled()
  })

  it('names the cause of an AggregateError, whose own message is empty', () => {
    const error = Object.assign(new Error(''), { errors: [new Error('connect ECONNREFUSED ::1:5432')] })
    expect(describeReadError(error)).toBe('connect ECONNREFUSED ::1:5432')
  })
})
