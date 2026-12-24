/**
 * A team whose unpaid subscription our grace period ended subscribes again: the provider is still retrying the old one,
 * so the checkout cancels it there first, and starts nothing when the provider does not confirm it.
 */
import { routeHarness, makeReq, asJson, sessionAs, MEMBER } from './input-validation/__helpers__/route-harness'
import { BillingOperationNotSupportedError } from '@/core/lib/billing/gateways/errors'

jest.mock('@/core/lib/services', () => ({
  MembershipService: { get: async () => ({ canPerformAction: () => ({ allowed: true }) }) },
  SubscriptionService: { getActive: async () => ({ id: 'sub-free', status: 'active', externalSubscriptionId: null, externalCustomerId: null }) },
}))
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
  jest.clearAllMocks()
  routeHarness.mocks.authenticateRequest.mockResolvedValue(sessionAs(MEMBER))
  routeHarness.mocks.queryWithRLS.mockImplementation(async (sql: string) =>
    /^SELECT id, "externalSubscriptionId"/.test(sql) ? [{ id: 'sub-old', externalSubscriptionId: 'ext_old', externalCustomerId: 'cus_1' }] : [])
  mockGateway.cancelSubscriptionImmediately.mockImplementation(async (id: string) => { calls.push(`cancel ${id}`) })
  jest.spyOn(console, 'error').mockImplementation(() => {})
  jest.spyOn(console, 'warn').mockImplementation(() => {})
})

test('the unpaid subscription is canceled before the checkout, which reuses its customer', async () => {
  expect((await start()).status).toBe(200)
  expect(calls).toEqual(['cancel ext_old', 'checkout cus_1'])
  expect(closed()).toHaveLength(1)
})

test('a provider with no immediate cancellation stops the future payments', async () => {
  mockGateway.cancelSubscriptionImmediately.mockRejectedValue(new BillingOperationNotSupportedError('no'))
  expect((await start()).status).toBe(200)
  expect(calls).toEqual(['cancel-later ext_old', 'checkout cus_1'])
})

test.each([
  ['Stripe', Object.assign(new Error('No such subscription'), { statusCode: 404 })],
  ['Polar', Object.assign(new Error('This subscription is already revoked.'), { name: 'AlreadyCanceledSubscription', statusCode: 403 })],
])('one that is already over at %s does not stop the checkout', async (_provider, error) => {
  mockGateway.cancelSubscriptionImmediately.mockRejectedValue(error)
  expect((await start()).status).toBe(200)
  expect(closed()).toHaveLength(1)
})

test.each([[500], [403], [undefined]])('the provider does not confirm it (%s): no checkout, and the row stays for the next try', async statusCode => {
  mockGateway.cancelSubscriptionImmediately.mockRejectedValue(Object.assign(new Error('refused'), { statusCode }))
  expect((await start()).status).toBe(500)
  expect(calls).toEqual([])
  expect(closed()).toHaveLength(0)
})
