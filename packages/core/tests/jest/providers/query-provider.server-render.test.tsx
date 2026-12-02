/**
 * @jest-environment node
 *
 * #606: the query client the areas share in the browser is never shared by server renders: each request gets its own,
 * so one visitor's data cannot reach another's HTML.
 */
import { renderToString } from 'react-dom/server'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { QueryProvider } from '@/core/providers/query-provider'

jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
jest.mock('sonner', () => ({ toast: { info: jest.fn() } }))

const clients: QueryClient[] = []
function Probe() {
  clients.push(useQueryClient())
  return null
}

it('two server renders use two clients', () => {
  renderToString(<QueryProvider><Probe /></QueryProvider>)
  renderToString(<QueryProvider><Probe /></QueryProvider>)
  expect(clients).toHaveLength(2)
  expect(clients[0]).not.toBe(clients[1])
})
