import { debugLog } from '../../../src/lib/utils/debug-log'

describe('debugLog', () => {
  const prev = process.env.NEXTSPARK_DEBUG
  afterEach(() => {
    jest.restoreAllMocks()
    if (prev === undefined) delete process.env.NEXTSPARK_DEBUG
    else process.env.NEXTSPARK_DEBUG = prev
  })

  it('prints only when NEXTSPARK_DEBUG is true or 1', () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined)
    for (const off of [undefined, '', '0', 'false', 'yes']) {
      if (off === undefined) delete process.env.NEXTSPARK_DEBUG
      else process.env.NEXTSPARK_DEBUG = off
      debugLog('quiet')
    }
    expect(log).not.toHaveBeenCalled()
    for (const on of ['true', '1']) {
      process.env.NEXTSPARK_DEBUG = on
      debugLog('loud')
    }
    expect(log).toHaveBeenCalledTimes(2)
    expect(log).toHaveBeenCalledWith('loud')
  })
})
