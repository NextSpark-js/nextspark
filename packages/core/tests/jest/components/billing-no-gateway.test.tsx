/**
 * Billing screens without a payment gateway (provider: 'none', #322): the pricing table still compares plans but
 * offers no checkout, and the portal button is gone even for a subscription that has an external customer.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const mockRegistry = {
  provider: 'none',
  plans: [
    { slug: 'free', name: 'Free', visibility: 'public', features: [], limits: {} },
    { slug: 'pro', name: 'Pro', visibility: 'public', price: { monthly: 1000 }, features: [], limits: {} },
  ],
  features: {},
  limits: {},
}
jest.mock('@nextsparkjs/registries/billing-registry', () => ({ BILLING_REGISTRY: mockRegistry }))

jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
jest.mock('sonner', () => ({ toast: { error: jest.fn() } }))
const mockUsePermission = jest.fn((_permission: string) => true)
jest.mock('@/core/lib/permissions/hooks', () => ({ usePermission: (p: string) => mockUsePermission(p) }))
jest.mock('@/core/hooks/useSubscription', () => ({
  useSubscription: () => ({
    planSlug: 'free',
    isReady: true,
    subscription: { externalCustomerId: 'cus_1', externalSubscriptionId: 'sub_1' },
  }),
}))

import { PricingTable } from '@/core/components/billing/PricingTable'
import { ManageBillingButton } from '@/core/components/billing/ManageBillingButton'

afterEach(() => {
  mockRegistry.provider = 'none'
})

describe('provider: none', () => {
  test('the pricing table lists the plans with no button to select one', () => {
    render(<PricingTable onSelectPlan={jest.fn()} />)

    expect(document.querySelector('[data-cy="pricing-plan-pro"]')).not.toBeNull()
    expect(document.querySelector('[data-cy="pricing-plan-free"]')).not.toBeNull()
    expect(document.querySelector('[data-cy^="pricing-select-"]')).toBeNull()
  })

  test('the portal button renders nothing', () => {
    const { container } = render(<ManageBillingButton />)

    expect(container).toBeEmptyDOMElement()
  })
})

describe('with a gateway', () => {
  test('the pricing table keeps its select buttons and the portal button shows', () => {
    mockRegistry.provider = 'stripe'

    render(<PricingTable onSelectPlan={jest.fn()} />)
    expect(document.querySelector('[data-cy="pricing-select-pro"]')).not.toBeNull()

    const { container } = render(<ManageBillingButton />)
    expect(container).not.toBeEmptyDOMElement()
  })

  test('the portal is asked for the active team', async () => {
    mockRegistry.provider = 'stripe'
    localStorage.setItem('activeTeamId', 'team-2')
    const fetchMock = jest.fn().mockResolvedValue({ ok: false, json: async () => ({ error: 'no' }) })
    const realFetch = global.fetch
    global.fetch = fetchMock as unknown as typeof fetch
    try {
      render(<ManageBillingButton />)
      fireEvent.click(screen.getByRole('button'))
      await waitFor(() => expect(fetchMock).toHaveBeenCalled())
      const [url, options] = fetchMock.mock.calls[0]
      expect(url).toBe('/api/v1/billing/portal')
      expect(new Headers(options.headers).get('x-team-id')).toBe('team-2')
      await waitFor(() => expect(screen.getByRole('button')).toBeEnabled())
    } finally {
      global.fetch = realFetch
      localStorage.clear()
    }
  })

  test('a role without team.billing.manage, which the route refuses, sees no portal button', () => {
    mockRegistry.provider = 'stripe'
    mockUsePermission.mockReturnValueOnce(false)
    const { container } = render(<ManageBillingButton />)
    expect(container).toBeEmptyDOMElement()
    expect(mockUsePermission).toHaveBeenCalledWith('team.billing.manage')
  })
})
