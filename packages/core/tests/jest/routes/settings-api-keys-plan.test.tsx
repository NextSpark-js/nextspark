/**
 * #745: the API refuses to create a key when the team's plan does not include it, so the API keys page says it in place
 * of the create buttons. The keys the team already has stay listed.
 */
import React from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

jest.mock('next-intl', () => jest.requireActual('../__mocks__/next-intl.js'))
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }))
jest.mock('@/core/contexts/TeamContext', () => ({ useOptionalTeamContext: () => null }))
jest.mock('@/core/components/api/keys/CreateApiKeyDialog', () => ({ CreateApiKeyDialog: () => null }))
jest.mock('@/core/components/api/keys/ApiKeyDisplay', () => ({ ApiKeyDisplay: () => null }))
jest.mock('@nextsparkjs/registries/billing-registry', () => ({
  BILLING_REGISTRY: { plans: [{ slug: 'free' }], limits: {}, actionMappings: { features: { 'api.generate_key': 'api_access' }, limits: {} } },
}))

import ApiKeysPage from '@/core/routes/dashboard/settings/api-keys/page'

const key = {
  id: 'k1', keyPrefix: 'ns_live_ab12', name: 'qa-key', scopes: ['tasks:read'], status: 'active', lastUsedAt: null, expiresAt: null,
  createdAt: '2026-12-01T10:00:00Z', usage_stats: { total_requests: 0, last_24h: 0, avg_response_time: null },
}

function renderPage(check: { allowed: boolean; reason?: string }, keys: unknown[]) {
  global.fetch = jest.fn(async (url: string) => ({
    ok: true,
    json: async () => (String(url).includes('check-action') ? { data: check } : { data: keys }),
  }) as Response) as unknown as typeof fetch
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ApiKeysPage />
    </QueryClientProvider>,
  )
}
const createButtons = () => document.querySelectorAll('[data-cy="api-keys-create-button"]')

it.each([['with keys', [key]], ['with none', []]])('a plan without the feature: the notice, and no create button (%s)', async (_name, keys) => {
  renderPage({ allowed: false, reason: 'feature_not_in_plan' }, keys)
  expect(await screen.findByText("This feature isn't in your plan")).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'View Plans' })).toHaveAttribute('href', '/dashboard/settings/plans')
  if (keys.length) expect(await screen.findByText('qa-key')).toBeInTheDocument()
  expect(createButtons()).toHaveLength(0)
})

it('a plan with the feature: the create button and no notice', async () => {
  renderPage({ allowed: true }, [key])
  await screen.findByText('qa-key')
  expect(createButtons()).toHaveLength(1)
  await waitFor(() => expect(createButtons()[0]).toBeEnabled())
  expect(document.querySelector('[data-cy="api-keys-plan-notice"]')).toBeNull()
})
