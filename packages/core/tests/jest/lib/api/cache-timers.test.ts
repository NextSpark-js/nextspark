/**
 * The cleanup timers of the in-memory caches must not keep a Node process alive: a `next dev` static-paths worker
 * that imports the caches otherwise outlives Next's 500 ms grace and is killed with SIGTERM (#ISSUE).
 */
describe('api cache cleanup timers', () => {
  const env = process.env.NODE_ENV
  afterEach(() => {
    ;(process.env as Record<string, string | undefined>).NODE_ENV = env
    jest.restoreAllMocks()
    jest.resetModules()
  })

  it('unrefs every cleanup interval of cache.ts', () => {
    ;(process.env as Record<string, string | undefined>).NODE_ENV = 'production'
    const unref = jest.fn()
    const spy = jest.spyOn(global, 'setInterval').mockImplementation((() => ({ unref })) as unknown as typeof setInterval)
    jest.isolateModules(() => {
      require('../../../../src/lib/api/cache')
    })
    expect(spy).toHaveBeenCalledTimes(3)
    expect(unref).toHaveBeenCalledTimes(3)
  })
})
