/** #745: the key is asked for the active team, whose plan decides: the dialog has to send it. */
import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

jest.mock('next-intl', () => jest.requireActual('../../__mocks__/next-intl.js'))
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }))

import { CreateApiKeyDialog } from '@/core/components/api/keys/CreateApiKeyDialog'

it('creates the key with the active team in the header', async () => {
  localStorage.setItem('activeTeamId', 'team-7')
  const fetchMock = jest.fn(async (..._args: [string, RequestInit]) => ({ ok: true, json: async () => ({ data: { id: 'k-1' } }) }))
  global.fetch = fetchMock as unknown as typeof fetch
  const onSuccess = jest.fn()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CreateApiKeyDialog open onClose={jest.fn()} onSuccess={onSuccess} />
    </QueryClientProvider>,
  )
  fireEvent.change(document.querySelector('#name')!, { target: { value: 'ci' } })
  fireEvent.click(document.getElementById('users:read')!)
  const buttons = screen.getAllByRole('button')
  fireEvent.click(buttons.filter(button => /create/i.test(button.textContent ?? '')).at(-1)!)
  await waitFor(() => expect(onSuccess).toHaveBeenCalledWith({ id: 'k-1' }))
  const [url, init] = fetchMock.mock.calls[0]
  expect(url).toBe('/api/v1/api-keys')
  expect(new Headers(init.headers).get('x-team-id')).toBe('team-7')
})
