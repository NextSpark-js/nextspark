/**
 * @jest-environment jsdom
 */

// #614: the custom fields of the settings panel are the `customFields` meta of the entity: the editor asks for it
// when it loads, and a save sends the list it holds in `settings` (the API cleans it and stores it as the meta)

import { describe, test, expect, jest, beforeEach } from '@jest/globals'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BuilderEditorView } from '@/core/components/dashboard/block-editor/builder-editor-view'

jest.mock('uuid', () => ({ v4: () => 'uuid' }))
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn() } }))
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }))
jest.mock('next/link', () => ({ __esModule: true, default: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }))
jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
jest.mock('@/core/contexts/sidebar-context', () => ({ useSidebar: () => ({ isCollapsed: false }) }))
jest.mock('@/core/lib/services/block.service', () => ({ BlockService: { getForScope: () => [] } }))
jest.mock('@/core/lib/test', () => ({ sel: (path: string) => path.split('.').pop() }))
jest.mock('@/core/components/dashboard/block-editor/block-picker', () => new Proxy({}, { get: () => () => null }))
jest.mock('@/core/components/dashboard/block-editor/block-canvas', () => new Proxy({}, { get: () => () => null }))
jest.mock('@/core/components/dashboard/block-editor/block-preview-canvas', () => new Proxy({}, { get: () => () => null }))
jest.mock('@/core/components/dashboard/block-editor/block-settings-panel', () => new Proxy({}, { get: () => () => null }))
jest.mock('@/core/components/dashboard/block-editor/batch-action-bar', () => new Proxy({}, { get: () => () => null }))
jest.mock('@/core/components/dashboard/block-editor/page-settings-panel', () => new Proxy({}, { get: () => () => null }))
jest.mock('@/core/components/dashboard/block-editor/entity-fields-sidebar', () => new Proxy({}, { get: () => () => null }))
// The settings panel stands in for the custom fields list: it shows what the editor holds and edits it
jest.mock('@/core/components/dashboard/block-editor/config-panel', () => ({
  ConfigPanel: ({ pageSettings, onPageSettingsChange }: { pageSettings: { seo: unknown; customFields: Array<{ key: string; value: string }> }; onPageSettingsChange: (s: unknown) => void }) => (
    <div>
      <span data-testid="held">{JSON.stringify(pageSettings.customFields)}</span>
      <button data-testid="add" onClick={() => onPageSettingsChange({ ...pageSettings, customFields: [...pageSettings.customFields, { key: ' color ', value: 'red' }, { key: '  ', value: 'ignored' }] })} />
      <button data-testid="clear" onClick={() => onPageSettingsChange({ ...pageSettings, customFields: [] })} />
    </div>
  ),
}))

const entityConfig = { access: { basePath: '/' }, name: 'pages', apiPath: 'pages', displayName: 'Pages', features: { enabled: true }, builder: { enabled: true } }
const fetchMock = jest.fn<typeof fetch>()

function renderEdit(metas?: Record<string, unknown>) {
  fetchMock.mockImplementation(async (_url, init) => init?.method === 'PATCH'
    ? new Response(JSON.stringify({ success: true, data: { id: 'p1' } }), { status: 200 })
    : new Response(JSON.stringify({ success: true, data: { id: 'p1', title: 'Old', slug: 'old', status: 'draft', blocks: [], ...(metas ? { metas } : {}) } }), { status: 200 }))
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } })
  render(<QueryClientProvider client={client}><BuilderEditorView entitySlug="pages" entityConfig={entityConfig as never} mode="edit" id="p1" /></QueryClientProvider>)
}
const patched = () => fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH')
const save = async () => {
  await waitFor(() => expect(document.querySelector('[data-cy="publishButton"]')).not.toBeNull())
  fireEvent.click(document.querySelector('[data-cy="publishButton"]') as HTMLElement)
  await waitFor(() => expect(patched()).toBeDefined())
  return JSON.parse(String(patched()?.[1]?.body))
}

beforeEach(() => {
  fetchMock.mockReset()
  global.fetch = fetchMock
})

describe('builder custom fields', () => {
  test('the editor asks for the meta and shows the stored list', async () => {
    renderEdit({ customFields: [{ key: 'author', value: 'Ana' }] })
    await waitFor(() => expect(screen.getByTestId('held')).toHaveTextContent('"author"'))
    expect(String(fetchMock.mock.calls[0][0])).toContain('/api/v1/pages/p1?metas=customFields')
  })

  test('a save sends the list the editor holds in settings, as it is, and no metas', async () => {
    renderEdit()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    fireEvent.click(await screen.findByTestId('add'))
    const body = await save()
    expect(body.settings.customFields).toEqual([{ key: ' color ', value: 'red' }, { key: '  ', value: 'ignored' }])
    expect(body).not.toHaveProperty('metas')
  })

  test('removing the last stored field sends an empty list', async () => {
    renderEdit({ customFields: [{ key: 'author', value: 'Ana' }] })
    await waitFor(() => expect(screen.getByTestId('held')).toHaveTextContent('"author"'))
    fireEvent.click(screen.getByTestId('clear'))
    expect((await save()).settings.customFields).toEqual([])
  })
})
