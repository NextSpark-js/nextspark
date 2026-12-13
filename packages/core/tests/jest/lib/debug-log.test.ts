import { debugLog } from '../../../src/lib/utils/debug-log'

describe('debugLog', () => {
  const prev = process.env.NEXTSPARK_DEBUG
  afterEach(() => { jest.restoreAllMocks(); process.env.NEXTSPARK_DEBUG = prev })
  it('prints only when NEXTSPARK_DEBUG=true', () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined)
    delete process.env.NEXTSPARK_DEBUG
    debugLog('quiet')
    expect(log).not.toHaveBeenCalled()
    process.env.NEXTSPARK_DEBUG = 'true'
    debugLog('loud')
    expect(log).toHaveBeenCalledWith('loud')
  })
})
