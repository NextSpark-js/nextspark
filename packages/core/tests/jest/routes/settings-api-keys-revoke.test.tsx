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
jest.mock('@/core/contexts/TeamContext', () => ({ useOptionalTeamContext: () => null }))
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

// the dialog opens from a menu item, so Radix would return the focus to a menu button that is not there: the page
// returns it to the button of the key's menu, which a keyboard user finds where they left it (#601)
it.each([['Cancel', 'cancelling'], ['Revoke key', 'confirming']])('%s returns the focus to the menu button of that key', async (button) => {
  renderPage()
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Revoke' }))
  fireEvent.click(screen.getByRole('button', { name: button }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await waitFor(() => expect(document.activeElement?.getAttribute('data-cy')).toBe('api-key-menu-k1'))
})

it('a revoke the API rejects shows the error and keeps the key', async () => {
  const { toast } = jest.requireMock('sonner')
  const inner = global.fetch as jest.Mock
  global.fetch = jest.fn(async (url: string, init?: { method?: string }) => (
    init?.method === 'DELETE' ? ({ ok: false, json: async () => ({ error: 'nope' }) } as Response) : inner(url, init)
  )) as unknown as typeof fetch
  renderPage()
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Revoke' }))
  fireEvent.click(screen.getByRole('button', { name: 'Revoke key' }))
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('nope')))
  expect(screen.getByText('qa-key')).toBeInTheDocument()
})

it.each(['en', 'es', 'de', 'fr', 'it', 'pt'])('%s has the texts of the confirmation', (lang) => {
  const file = path.join(__dirname, '../../../src/messages', lang, 'settings.json')
  const { revokeDialog } = JSON.parse(readFileSync(file, 'utf8')).apiKeys
  for (const field of ['title', 'description', 'cancel', 'confirm']) expect(typeof revokeDialog[field]).toBe('string')
  expect(revokeDialog.title).toContain('{name}')
})

// #627: the button of a key's menu is an icon; it is named after the key, so a screen reader says whose menu it opens
// (and where the focus lands after the dialog above)
it('the menu button of a key has an accessible name that includes the key', async () => {
  renderPage()
  expect(await screen.findByRole('button', { name: 'Actions for qa-key' })).toHaveAttribute('data-cy', 'api-key-menu-k1')
})

it.each(['en', 'es', 'de', 'fr', 'it', 'pt'])('%s names the menu button after the key', (lang) => {
  const file = path.join(__dirname, '../../../src/messages', lang, 'settings.json')
  const { menu } = JSON.parse(readFileSync(file, 'utf8')).apiKeys
  expect(menu.openMenu).toContain('{name}')
})

// #631: the copy button of a key is an icon too
it('the copy button of a key has an accessible name that includes the key', async () => {
  renderPage()
  expect(await screen.findByRole('button', { name: 'Copy the prefix of qa-key' })).toHaveAttribute('data-cy', 'api-key-copy-prefix-k1')
})

it.each(['en', 'es', 'de', 'fr', 'it', 'pt'])('%s names the copy button after the key', (lang) => {
  const file = path.join(__dirname, '../../../src/messages', lang, 'settings.json')
  expect(JSON.parse(readFileSync(file, 'utf8')).apiKeys.copyPrefix).toContain('{name}')
})

it('a key that is not active shows one status badge (#636)', async () => {
  const stored = { ...key, status: 'inactive' }
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ data: [stored] }) }) as Response) as unknown as typeof fetch
  renderPage()
  await screen.findByText('qa-key')
  expect(screen.getAllByText('Inactive')).toHaveLength(1)
})
