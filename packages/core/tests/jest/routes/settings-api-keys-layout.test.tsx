/**
 * #597: on the API keys page the masked key does not set the width of the card at a phone width. It wraps (a run of
 * bullets has no break opportunity of its own), and the text column of the card may shrink below it.
 */
import React from 'react'
import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

jest.mock('next-intl', () => jest.requireActual('../__mocks__/next-intl.js'))
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }))
jest.mock('@/core/contexts/TeamContext', () => ({ useOptionalTeamContext: () => null }))
jest.mock('@/core/components/api/keys/CreateApiKeyDialog', () => ({ CreateApiKeyDialog: () => null }))
jest.mock('@/core/components/api/keys/ApiKeyDisplay', () => ({ ApiKeyDisplay: () => null }))

import ApiKeysPage from '@/core/routes/dashboard/settings/api-keys/page'

const key = {
  id: 'k1', keyPrefix: 'ns_live_ab12', name: 'qa-key', scopes: ['tasks:read'], status: 'active', lastUsedAt: null, expiresAt: null,
  createdAt: '2026-12-01T10:00:00Z', usage_stats: { total_requests: 0, last_24h: 0, avg_response_time: null },
}

beforeEach(() => {
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ data: [key] }) }) as Response) as unknown as typeof fetch
})

it('the masked key wraps, in a column that can shrink, beside controls that keep their size', async () => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ApiKeysPage />
    </QueryClientProvider>,
  )
  const prefix = await screen.findByText(/ns_live_ab12/)
  expect(prefix.className).toContain('break-all')
  expect(prefix.closest('.min-w-0')).not.toBeNull()
  expect(screen.getByText('Active').closest('.shrink-0')).not.toBeNull()
})
