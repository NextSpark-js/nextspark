/**
 * /dashboard/settings/billing: a user without `settings.billing` goes back to /dashboard/settings, but
 * usePermission is false until the team context has chosen the current team, so the redirect waits for it.
 * Without a payment gateway (provider: 'none', #322) the page offers no upgrade or payment-method action, and the
 * usage tiles are the limits of the billing config with their real usage, not fixed numbers.
 * In the paid model (`defaultPlan: null`) a team has no plan until it pays: the page says so and leads to the plans.
 */
import React from 'react'
import { render, screen } from '@testing-library/react'
import enBilling from '@/core/messages/en/billing.json'

const replace = jest.fn()
const usePermission = jest.fn()
const useTeam = jest.fn()
const useInvoices = jest.fn()
const useSubscription = jest.fn()

const router = { replace, push: jest.fn() } // one stable object, like next's router
jest.mock('next/navigation', () => ({ useRouter: () => router }))
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }))
// `has` is false only for the plan that exists only in the database (slug "nolimit")
jest.mock('next-intl', () => ({
  useTranslations: () => Object.assign((key: string, v?: object) => (v ? `${key} ${JSON.stringify(v)}` : key), { has: (key: string) => !key.includes('nolimit') }),
}))
jest.mock('@nextsparkjs/core/lib/permissions/hooks', () => ({ usePermission: (p: string) => usePermission(p) }))
jest.mock('@nextsparkjs/core/hooks/useTeam', () => ({ useTeam: () => useTeam() }))
jest.mock('@nextsparkjs/core/hooks/useInvoices', () => ({ useInvoices: (o: unknown) => useInvoices(o) }))
jest.mock('@nextsparkjs/core/hooks/useSubscription', () => ({
  useSubscription: () => useSubscription(),
}))
jest.mock('@nextsparkjs/core/components/billing', () => ({
  InvoicesTable: () => null,
  UsageBar: ({ limitSlug }: { limitSlug: string }) => <div data-testid={`usage-bar-${limitSlug}`} />,
}))
jest.mock('@nextsparkjs/core/components/billing/ManageBillingButton', () => ({ ManageBillingButton: () => <button>portal</button> }))
const mockRegistry = {
  provider: 'stripe',
  defaultPlan: 'free' as string | null,
  plans: [{ slug: 'free', features: ['basic_analytics'] }, { slug: 'pro', features: ['*'] }],
  features: { basic_analytics: {}, api_access: {} },
  limits: { tasks: {}, team_members: {} },
}
jest.mock('@nextsparkjs/registries/billing-registry', () => ({ BILLING_REGISTRY: mockRegistry }))

import BillingPage from '../../../src/routes/dashboard/settings/billing/page'

beforeEach(() => {
  replace.mockClear()
  useSubscription.mockReturnValue({ planSlug: 'free', plan: null, isActive: true, isReady: true })
  useInvoices.mockReset()
  useInvoices.mockReturnValue({ data: { data: [], info: { total: 0 } }, isLoading: false })
  usePermission.mockReturnValue(true)
  useTeam.mockReturnValue({ isReady: true })
  mockRegistry.provider = 'stripe'
  mockRegistry.defaultPlan = 'free'
})

describe('paid model (defaultPlan: null)', () => {
  const none = { planSlug: null, plan: null, subscription: null, isActive: false, isPastDue: false, isReady: true, error: null }
  beforeEach(() => {
    mockRegistry.defaultPlan = null
    useSubscription.mockReturnValue(none)
  })

  test('a team without a plan is told so and sent to the plans, with no "Free", no usage and no payment method', () => {
    render(<BillingPage />)
    expect(screen.getByText('billing.noPlan.badge')).toBeInTheDocument()
    expect(screen.getByText('billing.noPlan.title')).toBeInTheDocument()
    expect(screen.getByText('billing.noPlan.description')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'billing.noPlan.button' })).toBeInTheDocument()
    expect(screen.queryByText('billing.currentPlan.free')).toBeNull()
    expect(screen.queryByTestId('usage-bar-tasks')).toBeNull()
    expect(screen.queryByText('billing.paymentMethod.title')).toBeNull()
  })

  test('a role that cannot manage billing is sent to the owner', () => {
    usePermission.mockImplementation((permission: string) => permission !== 'team.billing.manage')
    render(<BillingPage />)
    expect(screen.getByText('billing.noPlan.askOwner')).toBeInTheDocument()
  })

  test.each([
    ['while the subscription loads', { isReady: false }, () => true],
    ['when it could not be read', { error: new Error('500') }, () => true],
    ['for a role that may not read it', {}, (permission: string) => permission !== 'team.billing.view'],
  ])('%s, the page names no plan', (_label, state, allowed) => {
    usePermission.mockImplementation(allowed)
    useSubscription.mockReturnValue({ ...none, ...state })
    render(<BillingPage />)
    expect(screen.queryByText('billing.noPlan.badge')).toBeNull()
    expect(screen.queryByText('billing.currentPlan.free')).toBeNull()
  })

  test('provider none: it says there is no plan, with no button to a checkout that does not exist', () => {
    mockRegistry.provider = 'none'
    render(<BillingPage />)
    expect(screen.getByText('billing.noPlan.title')).toBeInTheDocument()
    expect(screen.queryByText('billing.noPlan.description')).toBeNull()
    expect(screen.queryByText('billing.noPlan.button')).toBeNull()
  })

  test.each([
    ['a free default plan', () => { mockRegistry.defaultPlan = 'free' }, 'billing.currentPlan.free'],
    ['no plans at all', () => { mockRegistry.plans = [] }, null],
  ])('a project with %s is not told "No plan"', (_label, configure, badge) => {
    const plans = mockRegistry.plans
    configure()
    try {
      render(<BillingPage />)
      expect(screen.queryByText('billing.noPlan.badge')).toBeNull()
      expect(screen.getByTestId('usage-bar-tasks')).toBeInTheDocument()
      if (badge) expect(screen.getByText(badge)).toBeInTheDocument()
    } finally {
      mockRegistry.plans = plans
    }
  })

  test('a team with a plan sees the usual page', () => {
    useSubscription.mockReturnValue({ ...none, planSlug: 'pro', isActive: true })
    render(<BillingPage />)
    expect(screen.getByText('plans.pro.name')).toBeInTheDocument()
    expect(screen.getByTestId('usage-bar-tasks')).toBeInTheDocument()
    expect(screen.getByText('billing.upgrade.button')).toBeInTheDocument()
  })
})

test('team still loading (permission false): nothing rendered, no redirect', () => {
  usePermission.mockReturnValue(false)
  useTeam.mockReturnValue({ isReady: false })
  const { container } = render(<BillingPage />)
  expect(container).toBeEmptyDOMElement()
  expect(replace).not.toHaveBeenCalled()
})

test('team ready and the permission is there: the page, no redirect', () => {
  render(<BillingPage />)
  expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument()
  expect(replace).not.toHaveBeenCalled()
})

test('team ready and no permission: redirects to /dashboard/settings', () => {
  usePermission.mockReturnValue(false)
  render(<BillingPage />)
  expect(replace).toHaveBeenCalledWith('/dashboard/settings')
})

test('usage tiles come from the billing limits, with their real usage', () => {
  render(<BillingPage />)
  expect(screen.getByTestId('usage-bar-tasks')).toBeInTheDocument()
  expect(screen.getByTestId('usage-bar-team_members')).toBeInTheDocument()
  expect(screen.queryByText('0 / 100')).toBeNull()
})

test('with a gateway: the upgrade action is there, and a team that never paid is sent to the plans, where the card is entered', () => {
  render(<BillingPage />)
  expect(screen.getByText('billing.upgrade.button')).toBeInTheDocument()
  expect(enBilling.quota.viewPlans).toBeTruthy()
  expect(screen.getByText('quota.viewPlans').closest('a')).toHaveAttribute('href', '/dashboard/settings/plans')
})

test('a team with a billing account gets the portal instead of "no payment method"', () => {
  useSubscription.mockReturnValue({ planSlug: 'pro', plan: null, subscription: { externalCustomerId: 'cus_1' }, isActive: true, isPastDue: false, isReady: true })
  render(<BillingPage />)
  expect(screen.getByRole('button', { name: 'portal' })).toBeInTheDocument()
  expect(screen.queryByText('billing.paymentMethod.noMethod')).toBeNull()
  expect(screen.queryByText('quota.viewPlans')).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
})

test('a past_due team reads that its payment failed, with the portal next to it', () => {
  useSubscription.mockReturnValue({ planSlug: 'pro', plan: null, subscription: { externalCustomerId: 'cus_1' }, isActive: false, isPastDue: true, isReady: true })
  render(<BillingPage />)
  const alert = screen.getByRole('alert')
  expect(alert).toHaveTextContent('billing.pastDue.title')
  expect(alert).toContainElement(screen.getAllByRole('button', { name: 'portal' })[0])
})

test('a role that sees the page but cannot open the portal is sent to the owner', () => {
  usePermission.mockImplementation((permission: string) => permission !== 'team.billing.manage')
  useSubscription.mockReturnValue({ planSlug: 'pro', plan: null, subscription: { externalCustomerId: 'cus_1' }, isActive: false, isPastDue: true, isReady: true })
  render(<BillingPage />)
  expect(screen.getByRole('alert')).toHaveTextContent('billing.pastDue.askOwner')
  expect(screen.getByText('billing.paymentMethod.managedByOwner')).toBeInTheDocument()
})

test('provider none: no upgrade and no payment method', () => {
  mockRegistry.provider = 'none'
  render(<BillingPage />)
  expect(screen.queryByText('billing.upgrade.title')).toBeNull()
  expect(screen.queryByText('billing.upgrade.button')).toBeNull()
  expect(screen.queryByText('quota.viewPlans')).toBeNull()
  expect(screen.getByTestId('usage-bar-tasks')).toBeInTheDocument()
})

test('without the permission the invoices are not requested (the route answers 403)', () => {
  usePermission.mockReturnValue(false)
  render(<BillingPage />)
  expect(useInvoices).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }))
  expect(useInvoices).not.toHaveBeenCalledWith(expect.objectContaining({ enabled: true }))
})

test('with the permission the invoices are requested', () => {
  render(<BillingPage />)
  expect(useInvoices).toHaveBeenCalledWith(expect.objectContaining({ enabled: true }))
})

test('a plan of the config shows its translated name', () => {
  render(<BillingPage />)
  expect(screen.getByText('plans.free.name')).toBeInTheDocument()
})

test('a plan that exists only in the database shows the name from the API, not a missing message key', () => {
  useSubscription.mockReturnValue({ planSlug: 'nolimit', plan: { name: 'No Limit' }, isActive: true, isReady: true })
  render(<BillingPage />)
  expect(screen.getByText('No Limit')).toBeInTheDocument()
  expect(screen.queryByText('plans.nolimit.name')).toBeNull()
})

test('a plan that exists only in the database and has no name falls back to its slug', () => {
  useSubscription.mockReturnValue({ planSlug: 'nolimit', plan: null, isActive: true, isReady: true })
  render(<BillingPage />)
  expect(screen.getByText('nolimit')).toBeInTheDocument()
})

test('the feature list is the one of the current plan in the config', () => {
  render(<BillingPage />)
  expect(screen.getByText('features.basic_analytics')).toBeInTheDocument()
  expect(screen.queryByText('features.api_access')).toBeNull()
  expect(screen.queryByText('billing.features.basicSupport')).toBeNull()
})

test('a plan with "*" lists every feature of the config', () => {
  useSubscription.mockReturnValue({ planSlug: 'pro', plan: null, isActive: true, isReady: true })
  render(<BillingPage />)
  expect(screen.getByText('features.basic_analytics')).toBeInTheDocument()
  expect(screen.getByText('features.api_access')).toBeInTheDocument()
})

test('the features card is titled with the name of the current plan', () => {
  useSubscription.mockReturnValue({ planSlug: 'pro', plan: null, isActive: true, isReady: true })
  render(<BillingPage />)
  expect(screen.getByText('billing.features.title {"plan":"plans.pro.name"}')).toBeInTheDocument()
})

test('a plan with no features, or one that only exists in the database, hides the features card', () => {
  useSubscription.mockReturnValue({ planSlug: 'nolimit', plan: { name: 'No Limit' }, isActive: true, isReady: true })
  const { unmount } = render(<BillingPage />)
  expect(screen.queryByText(/^billing\.features\.title/)).toBeNull()
  unmount()
  mockRegistry.plans.push({ slug: 'bare', features: [] })
  try {
    useSubscription.mockReturnValue({ planSlug: 'bare', plan: null, isActive: true, isReady: true })
    render(<BillingPage />)
    expect(screen.queryByText(/^billing\.features\.title/)).toBeNull()
  } finally {
    mockRegistry.plans.pop()
  }
})

test('with a gateway: the upsell links to the plans, with no Contact Sales button', () => {
  render(<BillingPage />)
  expect(screen.getByText('billing.upgrade.ready')).toBeInTheDocument()
  expect(screen.getByText('billing.upgrade.viewPricing')).toBeInTheDocument()
  expect(screen.queryByText('billing.upgrade.contactSales')).toBeNull()
})

test('provider none: no upsell', () => {
  mockRegistry.provider = 'none'
  render(<BillingPage />)
  expect(screen.getByText('features.basic_analytics')).toBeInTheDocument()
  expect(screen.queryByText('billing.upgrade.ready')).toBeNull()
  expect(screen.queryByText('billing.upgrade.explore')).toBeNull()
  expect(screen.queryByText('billing.upgrade.viewPricing')).toBeNull()
})

test('no limits configured: says so instead of an empty card', () => {
  const limits = mockRegistry.limits
  mockRegistry.limits = {}
  try {
    render(<BillingPage />)
    expect(screen.getByText('usage.noLimits')).toBeInTheDocument()
  } finally {
    mockRegistry.limits = limits
  }
})
