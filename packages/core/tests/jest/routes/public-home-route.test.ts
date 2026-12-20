/**
 * @jest-environment node
 *
 * `/` of a project with no home page goes to the dashboard with a temporary redirect for any client (#724): a prerendered
 * page that calls redirect() answered 200 with a year of cache and an empty <main> to a client without JavaScript.
 */
import { GET, HEAD } from '../../../src/routes/(public)/route'

describe('core default home route', () => {
  test.each([
    ['https://app.test/', '/dashboard'],
    ['https://app.test/?ref=a&x=1', '/dashboard?ref=a&x=1'],
  ])('%s answers 307 to %s, not cacheable', (url, location) => {
    for (const handler of [GET, HEAD]) {
      const response = handler(new Request(url))
      expect(response.status).toBe(307)
      expect(response.headers.get('location')).toBe(location)
      expect(response.headers.get('cache-control')).toBeNull()
    }
  })

  test('under a basePath the Location carries it', () => {
    const previous = process.env.__NEXT_ROUTER_BASEPATH
    process.env.__NEXT_ROUTER_BASEPATH = '/base'
    try {
      expect(GET(new Request('https://app.test/base?x=1')).headers.get('location')).toBe('/base/dashboard?x=1')
    } finally {
      if (previous === undefined) delete process.env.__NEXT_ROUTER_BASEPATH
      else process.env.__NEXT_ROUTER_BASEPATH = previous
    }
  })
})
