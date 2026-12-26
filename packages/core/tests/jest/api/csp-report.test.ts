/**
 * POST /api/csp-report logs CSP violations in the formats browsers send (#791): the Reporting API (`report-to`: a JSON
 * array as `application/reports+json`; from WebKit, one report on its own as `application/csp-report`) and the older
 * `report-uri` one (`application/csp-report`).
 * The route is public, so what one request can write to the log is bounded.
 */
import { NextRequest } from 'next/server'

jest.mock('@nextsparkjs/core/lib/api', () => ({ checkDistributedRateLimit: null, createRateLimitErrorResponse: null }))

import { POST } from '@/core/routes/api/csp-report/route'

const send = (contentType: string, body: unknown) =>
  POST(new NextRequest('http://localhost/api/csp-report', { method: 'POST', headers: { 'content-type': contentType }, body: JSON.stringify(body) }))

const violation = (body: Record<string, unknown> = {}) => ({
  type: 'csp-violation',
  age: 10,
  url: 'https://example.com/',
  user_agent: 'test',
  body: {
    documentURL: 'https://example.com/',
    blockedURL: 'https://blocked.example/x.png',
    effectiveDirective: 'img-src',
    sourceFile: 'https://example.com/app.js',
    lineNumber: 3,
    columnNumber: 7,
    sample: 'alert(1)',
    disposition: 'enforce',
    ...body,
  },
})

let warn: jest.SpyInstance
const logged = () => warn.mock.calls.filter(([message]) => String(message).startsWith('[CSP Violation')).map(([, fields]) => fields)

beforeEach(() => { warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined) })
afterEach(() => { warn.mockRestore() })

test('a Reporting API batch is answered 204 and each CSP violation in it is logged', async () => {
  const response = await send('application/reports+json', [violation(), violation({ blockedURL: 'inline', effectiveDirective: 'script-src-elem' })])

  expect(response.status).toBe(204)
  expect(logged()).toEqual([
    expect.objectContaining({
      documentUri: 'https://example.com/',
      blockedUri: 'https://blocked.example/x.png',
      effectiveDirective: 'img-src',
      sourceFile: 'https://example.com/app.js',
      lineNumber: 3,
      columnNumber: 7,
      scriptSample: 'alert(1)',
      disposition: 'enforce',
    }),
    expect.objectContaining({ blockedUri: 'inline', effectiveDirective: 'script-src-elem' }),
  ])
})

test('reports of another type, and entries that are not reports, are answered 204 and not logged', async () => {
  const response = await send('application/reports+json; charset=utf-8', [{ type: 'deprecation', body: { id: 'x' } }, null, 5, { type: 'csp-violation' }, violation()])

  expect(response.status).toBe(204)
  expect(logged()).toHaveLength(1)
})

test('one report on its own, as WebKit sends it for report-to, is logged', async () => {
  const response = await send('application/csp-report', violation())

  expect(response.status).toBe(204)
  expect(logged()).toEqual([expect.objectContaining({ blockedUri: 'https://blocked.example/x.png', effectiveDirective: 'img-src' })])
})

test('the report-uri format is still logged', async () => {
  const response = await send('application/csp-report', {
    'csp-report': { 'document-uri': 'https://example.com/', 'violated-directive': 'img-src', 'effective-directive': 'img-src', 'blocked-uri': 'https://blocked.example/x.png', 'script-sample': 'x' },
  })

  expect(response.status).toBe(204)
  expect(logged()).toEqual([
    expect.objectContaining({ documentUri: 'https://example.com/', violatedDirective: 'img-src', effectiveDirective: 'img-src', blockedUri: 'https://blocked.example/x.png', scriptSample: 'x' }),
  ])
})

test('an unrelated content type is still answered 400', async () => {
  expect((await send(`text/plain; x=${'x'.repeat(5000)}`, [violation()])).status).toBe(400)
  expect(warn.mock.calls.flat().join(' ').length).toBeLessThan(400)
  expect(logged()).toHaveLength(0)
})

test('one request logs at most 20 violations, and says how many it left out', async () => {
  const response = await send('application/reports+json', Array.from({ length: 25 }, () => violation()))

  expect(response.status).toBe(204)
  expect(logged()).toHaveLength(20)
  expect(warn.mock.calls.flat().join(' ')).toContain('5 more violations not logged')
})

test('long values are cut, and values of another type are left out of the log', async () => {
  const long = `https://example.com/${'x'.repeat(5000)}`
  await send('application/reports+json', [violation({ documentURL: long, sourceFile: { nested: long }, lineNumber: '3' })])
  await send('application/csp-report', { 'csp-report': { 'document-uri': long, 'source-file': [long] } })

  for (const fields of logged()) {
    expect(fields.documentUri).toHaveLength(300)
    expect(fields.sourceFile).toBeUndefined()
    expect(fields.lineNumber).toBeUndefined()
  }
  expect(logged()).toHaveLength(2)
})
