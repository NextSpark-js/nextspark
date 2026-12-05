/**
 * @jest-environment jsdom
 */

// #613: the editor's SEO panel loads the SEO columns of the stored row and a save writes them back

import { describe, test, expect, jest, beforeEach } from '@jest/globals'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { entityMutations } from '@/core/lib/api/entities'
import { BuilderEditorView } from '@/core/components/dashboard/block-editor/builder-editor-view'

let mockTeam: unknown
jest.mock('@/core/contexts/TeamContext', () => ({ useOptionalTeamContext: () => mockTeam }))
jest.mock('uuid', () => ({ v4: () => 'uuid' }))
const mockToastError = jest.fn()
const mockToastSuccess = jest.fn()
jest.mock('sonner', () => ({ toast: { error: (...args: unknown[]) => mockToastError(...args), success: (...args: unknown[]) => mockToastSuccess(...args) } }))
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }))
jest.mock('next/link', () => ({ __esModule: true, default: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }))
jest.mock('next-intl', () => ({ useTranslations: () => (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) }))
jest.mock('@/core/contexts/sidebar-context', () => ({ useSidebar: () => ({ isCollapsed: false }) }))
jest.mock('@/core/lib/services/block.service', () => ({ BlockService: { getForScope: () => [] } }))
jest.mock('@/core/lib/test', () => ({ sel: (path: string) => path.split('.').pop() }))
// The panels around the header are not under test (and pull in the media library and the auth client)
jest.mock('@/core/components/dashboard/block-editor/block-picker', () => new Proxy({}, { get: () => () => null }))
jest.mock('@/core/components/dashboard/block-editor/block-canvas', () => new Proxy({}, { get: () => () => null }))
jest.mock('@/core/components/dashboard/block-editor/block-preview-canvas', () => new Proxy({}, { get: () => () => null }))
jest.mock('@/core/components/dashboard/block-editor/block-settings-panel', () => new Proxy({}, { get: () => () => null }))
jest.mock('@/core/components/dashboard/block-editor/batch-action-bar', () => new Proxy({}, { get: () => () => null }))
jest.mock('@/core/components/dashboard/block-editor/entity-fields-sidebar', () => new Proxy({}, { get: () => () => null }))
// The settings panel stands in for the SEO controls: it shows what the editor holds and sets the two flags
jest.mock('@/core/components/dashboard/block-editor/config-panel', () => ({
  ConfigPanel: ({ entityFields, hiddenFields, onEntityFieldChange }: { entityFields: Record<string, unknown>; hiddenFields?: string[]; onEntityFieldChange: (field: string, value: unknown) => void }) => (
    <div>
      <span data-testid="held">{JSON.stringify(entityFields)}</span>
      <span data-testid="hidden">{JSON.stringify(hiddenFields)}</span>
      <button data-testid="restore" onClick={() => onEntityFieldChange('seoTitle', 'Stored title')} />
      <button data-testid="hide" onClick={() => { onEntityFieldChange('noindex', true); onEntityFieldChange('nofollow', true); onEntityFieldChange('seoTitle', 'Meta') }} />
    </div>
  ),
}))

const base = { access: { basePath: '/' }, name: 'pages', apiPath: 'pages', displayName: 'Pages', features: { enabled: true } }
const stored = { id: 'p1', title: 'Old', slug: 'old', status: 'draft', blocks: [], seoTitle: 'Stored title', seoDescription: null, noindex: true, nofollow: false }
const fetchMock = jest.fn<typeof fetch>()

function renderEdit(entityConfig: Record<string, unknown>) {
  fetchMock.mockImplementation(async (_url, init) => init?.method === 'PATCH'
    ? new Response(JSON.stringify({ success: true, data: { id: 'p1' } }), { status: 200 })
    : new Response(JSON.stringify({ success: true, data: stored }), { status: 200 }))
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } })
  render(<QueryClientProvider client={client}><BuilderEditorView entitySlug="pages" entityConfig={entityConfig as never} mode="edit" id="p1" /></QueryClientProvider>)
}
const saved = () => JSON.parse(String(fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH')?.[1]?.body))
const save = () => fireEvent.click(document.querySelector('[data-cy="publishButton"]') as HTMLElement)

beforeEach(() => {
  mockToastSuccess.mockClear()
  fetchMock.mockReset()
  global.fetch = fetchMock
})

describe('builder create with fields hidden from the role (#677)', () => {
  const rule = { fieldVisibility: [{ roles: ['member'], hideFields: ['seoDescription'] }, { roles: ['owner'], hideFields: ['ogImage'] }] }
  const renderCreate = (access: unknown) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(<QueryClientProvider client={client}><BuilderEditorView entitySlug="pages" entityConfig={{ ...base, access, builder: { enabled: true } } as never} mode="create" /></QueryClientProvider>)
  }
  afterEach(() => { mockTeam = undefined })

  test('the panel is told to hide what the rule hides from the team role', () => {
    mockTeam = { currentTeam: { id: 't1' }, userTeams: [{ team: { id: 't1' }, role: 'member' }] }
    renderCreate({ basePath: '/', ...rule })
    expect(JSON.parse(screen.getByTestId('hidden').textContent as string)).toEqual(['seoDescription'])
  })

  test('another role, no team or no rule hides nothing', () => {
    mockTeam = { currentTeam: { id: 't1' }, userTeams: [{ team: { id: 't1' }, role: 'viewer' }] }
    renderCreate({ basePath: '/', ...rule })
    expect(JSON.parse(screen.getByTestId('hidden').textContent as string)).toEqual([])
  })
})

describe('builder SEO columns', () => {
  test('the stored columns fill the SEO panel, and a save that does not touch them sends none (#633)', async () => {
    renderEdit({ ...base, builder: { enabled: true } })
    await waitFor(() => expect(screen.getByTestId('held')).toHaveTextContent('"noindex":true'))
    expect(JSON.parse(screen.getByTestId('held').textContent as string)).toMatchObject({ seoTitle: 'Stored title', seoDescription: null, noindex: true, nofollow: false })
    save()
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(true))
    for (const column of ['seoTitle', 'seoDescription', 'seoKeywords', 'ogImage', 'noindex', 'nofollow']) expect(saved()).not.toHaveProperty(column)
  })

  test('the columns the API left out of the stored row are the ones the panel is told to hide (#671)', async () => {
    const { seoDescription: _hidden, ...withoutDescription } = { ...stored, seoKeywords: 'k', ogImage: null }
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ success: true, data: withoutDescription }), { status: 200 }))
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(<QueryClientProvider client={client}><BuilderEditorView entitySlug="pages" entityConfig={{ ...base, builder: { enabled: true } } as never} mode="edit" id="p1" /></QueryClientProvider>)
    await waitFor(() => expect(screen.getByTestId('held')).toHaveTextContent('Stored title'))
    expect(JSON.parse(screen.getByTestId('hidden').textContent as string)).toEqual(['seoDescription'])
  })

  test('what the panel sets is what a save writes', async () => {
    renderEdit({ ...base, builder: { enabled: true } })
    await waitFor(() => expect(screen.getByTestId('held')).toHaveTextContent('Stored title'))
    fireEvent.click(screen.getByTestId('hide'))
    save()
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(true))
    expect(saved()).toMatchObject({ seoTitle: 'Meta', nofollow: true })
    expect(saved()).not.toHaveProperty('noindex') // already true in the stored row: not sent again
    expect(saved()).not.toHaveProperty('seoDescription')
  })

  test.each([
    ['the refetch after the save fails', async () => { throw new Error('network down') }],
    ['the refetch after the save has not arrived', () => new Promise<Response>(() => {})],
  ])('a column set back to the loaded value after a save is sent again when %s (#650)', async (_name, refetch) => {
    renderEdit({ ...base, builder: { enabled: true } })
    await waitFor(() => expect(screen.getByTestId('held')).toHaveTextContent('Stored title'))
    fireEvent.click(screen.getByTestId('hide'))
    save()
    await waitFor(() => expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH')).toHaveLength(1))
    // from now on the row is not read again: the editor still holds the one from before the save
    fetchMock.mockImplementation(async (_url, init) => init?.method === 'PATCH'
      ? new Response(JSON.stringify({ success: true, data: { id: 'p1' } }), { status: 200 })
      : refetch())
    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalled())
    fireEvent.click(screen.getByTestId('restore'))
    save()
    await waitFor(() => expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH')).toHaveLength(2))
    const second = JSON.parse(String(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH')[1][1]?.body))
    expect(second).toMatchObject({ seoTitle: 'Stored title' })
  })

  test('once the refetched row is applied it is the baseline again, not what the editor saved before (#650)', async () => {
    renderEdit({ ...base, builder: { enabled: true } })
    await waitFor(() => expect(screen.getByTestId('held')).toHaveTextContent('Stored title'))
    fireEvent.click(screen.getByTestId('hide'))
    // somebody else changed the title meanwhile: the row the refetch brings is not the one this editor saved
    fetchMock.mockImplementation(async (_url, init) => init?.method === 'PATCH'
      ? new Response(JSON.stringify({ success: true, data: { id: 'p1' } }), { status: 200 })
      : new Response(JSON.stringify({ success: true, data: { ...stored, seoTitle: 'Other', noindex: true, nofollow: true } }), { status: 200 }))
    save()
    await waitFor(() => expect(screen.getByTestId('held')).toHaveTextContent('Other'))
    fireEvent.click(screen.getByTestId('hide'))
    save()
    await waitFor(() => expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH')).toHaveLength(2))
    expect(JSON.parse(String(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH')[1][1]?.body))).toMatchObject({ seoTitle: 'Meta' })
  })

  test('an entity without the SEO panel sends no SEO column', async () => {
    renderEdit({ ...base, builder: { enabled: true, seo: false } })
    await waitFor(() => expect(screen.getByDisplayValue('Old')).toBeInTheDocument())
    save()
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(true))
    for (const column of ['seoTitle', 'seoDescription', 'seoKeywords', 'ogImage', 'noindex', 'nofollow']) expect(saved()).not.toHaveProperty(column)
  })

  test('a refused field shows the translated refusal (#633)', async () => {
    renderEdit({ ...base, builder: { enabled: true } })
    fetchMock.mockImplementation(async (_url, init) => init?.method === 'PATCH'
      ? new Response(JSON.stringify({ success: false, error: "Role 'member' is not allowed to modify field(s): seoTitle", code: 'FIELD_MODIFICATION_DENIED', details: { fields: ['seoTitle'] } }), { status: 403 })
      : new Response(JSON.stringify({ success: true, data: stored }), { status: 200 }))
    await waitFor(() => expect(screen.getByTestId('held')).toHaveTextContent('Stored title'))
    fireEvent.click(screen.getByTestId('hide'))
    save()
    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith('messages.fieldDenied:{"fields":"seoTitle"}')) // the field travels in the message (#651)
  })

  test('a new page sends the SEO columns set in the panel and no other (#633)', async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ success: true, data: { id: 'p2' } }), { status: 200 }))
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } })
    render(<QueryClientProvider client={client}><BuilderEditorView entitySlug="pages" entityConfig={{ ...base, builder: { enabled: true } } as never} mode="create" /></QueryClientProvider>)
    fireEvent.change(document.querySelector('input') as HTMLInputElement, { target: { value: 'New' } })
    fireEvent.click(screen.getByTestId('hide'))
    save()
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(true))
    const body = JSON.parse(String(fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')?.[1]?.body))
    expect(body).toMatchObject({ seoTitle: 'Meta', noindex: true, nofollow: true })
    for (const column of ['seoDescription', 'seoKeywords', 'ogImage']) expect(body).not.toHaveProperty(column)
  })
})
