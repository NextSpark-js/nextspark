/**
 * A team whose unpaid subscription our grace period ended subscribes again: the provider is still retrying the old one,
 * so the checkout cancels it there before it hands out the payment page, and hands out none when it is not confirmed.
 */
import { routeHarness, makeReq, asJson, sessionAs, MEMBER } from './input-validation/__helpers__/route-harness'
import { BillingOperationNotSupportedError } from '@/core/lib/billing/gateways/errors'

jest.mock('@/core/lib/services', () => ({
  MembershipService: { get: async () => ({ canPerformAction: () => ({ allowed: true }) }) },
  SubscriptionService: { getActive: async () => ({ id: 'sub-free', status: 'active', externalSubscriptionId: null, externalCustomerId: null }) },
}))
let scheduled = false
const calls: string[] = []
const mockGateway = {
  cancelSubscriptionImmediately: jest.fn(),
  cancelSubscriptionAtPeriodEnd: jest.fn(async (id: string) => { calls.push(`cancel-later ${id}`) }),
  createCheckoutSession: jest.fn(async (params: { customerId?: string }) => { calls.push(`checkout ${params.customerId}`); return { id: 'cs_1', url: 'https://pay.example.test' } }),
}
jest.mock('@/core/lib/billing/gateways/factory', () => ({ getBillingGateway: async () => mockGateway }))

import { POST as checkout } from '@/app/api/v1/billing/checkout/route'

const start = () => checkout(makeReq('POST', '/api/v1/billing/checkout', asJson({ planSlug: 'pro', billingPeriod: 'monthly' }), { 'x-team-id': 'team-1' }), undefined as never)
const closed = () => routeHarness.mocks.queryWithRLS.mock.calls.filter(([sql]: unknown[]) => /UPDATE "subscriptions" SET status = 'canceled'/.test(String(sql)))

beforeEach(() => {
  routeHarness.reset()
  calls.length = 0
  scheduled = false
  jest.clearAllMocks()
  routeHarness.mocks.authenticateRequest.mockResolvedValue(sessionAs(MEMBER))
  routeHarness.mocks.queryWithRLS.mockImplementation(async (sql: string) =>
    /^SELECT id, "externalSubscriptionId"/.test(sql) ? [{ id: 'sub-old', externalSubscriptionId: 'ext_old', cancelAtPeriodEnd: scheduled }] : [])
  routeHarness.mocks.queryOneWithRLS.mockImplementation(async (sql: string) => /^SELECT "externalCustomerId"/.test(sql) ? { externalCustomerId: 'cus_1' } : null)
  mockGateway.cancelSubscriptionImmediately.mockImplementation(async (id: string) => { calls.push(`cancel ${id}`) })
  jest.spyOn(console, 'error').mockImplementation(() => {})
  jest.spyOn(console, 'warn').mockImplementation(() => {})
})

test('the unpaid subscription is canceled before the payment page is handed out, and its customer is kept', async () => {
  expect((await start()).status).toBe(200)
  expect(calls).toEqual(['checkout cus_1', 'cancel ext_old'])
  expect(closed()).toHaveLength(1)
})

test('a provider with no immediate cancellation stops the future payments', async () => {
  mockGateway.cancelSubscriptionImmediately.mockRejectedValue(new BillingOperationNotSupportedError('no'))
  expect((await start()).status).toBe(200)
  expect(calls).toEqual(['checkout cus_1', 'cancel-later ext_old'])
})

test('one already canceled at such a provider is not canceled again', async () => {
  scheduled = true
  mockGateway.cancelSubscriptionImmediately.mockRejectedValue(new BillingOperationNotSupportedError('no'))
  expect((await start()).status).toBe(200)
  expect(calls).toEqual(['checkout cus_1'])
  expect(closed()).toHaveLength(1)
})

test('a plan the provider refuses leaves the old subscription alone', async () => {
  mockGateway.createCheckoutSession.mockRejectedValueOnce(new Error('No price ID configured'))
  expect((await start()).status).toBe(500)
  expect(mockGateway.cancelSubscriptionImmediately).not.toHaveBeenCalled()
  expect(closed()).toHaveLength(0)
})

test.each([
  ['Stripe', Object.assign(new Error('No such subscription'), { statusCode: 404 })],
  ['Polar', Object.assign(new Error('This subscription is already revoked.'), { name: 'AlreadyCanceledSubscription', statusCode: 403 })],
])('one that is already over at %s does not stop the checkout', async (_provider, error) => {
  mockGateway.cancelSubscriptionImmediately.mockRejectedValue(error)
  expect((await start()).status).toBe(200)
  expect(closed()).toHaveLength(1)
})

test.each([[500], [403], [undefined]])('the provider does not confirm it (%s): no payment page, and the row stays for the next try', async statusCode => {
  mockGateway.cancelSubscriptionImmediately.mockRejectedValue(Object.assign(new Error('refused'), { statusCode }))
  const response = await start()
  expect(response.status).toBe(500)
  expect(JSON.stringify(await response.json())).not.toContain('pay.example.test')
  expect(closed()).toHaveLength(0)
})
