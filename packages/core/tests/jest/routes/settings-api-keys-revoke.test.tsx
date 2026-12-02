/**
 * #601: "Revoke" on the API keys page asks for confirmation, naming the key, and revokes nothing until it is confirmed.
 */
import React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { readFileSync } from 'node:fs'
import path from 'node:path'

jest.mock('next-intl', () => jest.requireActual('../__mocks__/next-intl.js'))
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }))
jest.mock('@/core/components/api/keys/CreateApiKeyDialog', () => ({ CreateApiKeyDialog: () => null }))
jest.mock('@/core/components/api/keys/ApiKeyDisplay', () => ({ ApiKeyDisplay: () => null }))
jest.mock('@/core/components/ui/dropdown-menu', () => {
  const Pass = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>
  const Item = ({ children, onClick, disabled }: { children?: React.ReactNode; onClick?: () => void; disabled?: boolean }) => (
    <button role="menuitem" disabled={disabled} onClick={onClick}>{children}</button>
  )
  return { DropdownMenu: Pass, DropdownMenuContent: Pass, DropdownMenuTrigger: Pass, DropdownMenuItem: Item }
})

import ApiKeysPage from '@/core/routes/dashboard/settings/api-keys/page'

const key = {
  id: 'k1', keyPrefix: 'ns_live_ab12', name: 'qa-key', scopes: ['tasks:read'], status: 'active', lastUsedAt: null, expiresAt: null,
  createdAt: '2026-12-01T10:00:00Z', usage_stats: { total_requests: 0, last_24h: 0, avg_response_time: null },
}
const calls: { url: string; method: string }[] = []

beforeEach(() => {
  calls.length = 0
  global.fetch = jest.fn(async (url: string, init?: { method?: string }) => {
    calls.push({ url: String(url), method: init?.method ?? 'GET' })
    const body = init?.method === 'DELETE' ? { data: { ...key, status: 'inactive' } } : { data: [key] }
    return { ok: true, json: async () => body } as Response
  }) as unknown as typeof fetch
})

const renderPage = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <ApiKeysPage />
  </QueryClientProvider>,
)
const revokes = () => calls.filter(c => c.method === 'DELETE')

it('opens a confirmation that names the key and revokes nothing yet', async () => {
  renderPage()
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Revoke' }))
  expect(screen.getByRole('dialog')).toHaveTextContent('Revoke "qa-key"?')
  expect(revokes()).toHaveLength(0)
})

it('cancelling revokes nothing', async () => {
  renderPage()
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Revoke' }))
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(revokes()).toHaveLength(0)
})

it('confirming revokes that key once', async () => {
  renderPage()
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Revoke' }))
  fireEvent.click(screen.getByRole('button', { name: 'Revoke key' }))
  await waitFor(() => expect(revokes()).toHaveLength(1))
  expect(revokes()[0].url).toContain('/api/v1/api-keys/k1')
})

it.each(['en', 'es', 'de', 'fr', 'it', 'pt'])('%s has the texts of the confirmation', (lang) => {
  const file = path.join(__dirname, '../../../src/messages', lang, 'settings.json')
  const { revokeDialog } = JSON.parse(readFileSync(file, 'utf8')).apiKeys
  for (const field of ['title', 'description', 'cancel', 'confirm']) expect(typeof revokeDialog[field]).toBe('string')
  expect(revokeDialog.title).toContain('{name}')
})
