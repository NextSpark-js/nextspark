/**
 * @jest-environment jsdom
 */

// #591: a dashboard layout of the project that replaces DashboardShell has no SidebarProvider; the builder must open there
// beside the sidebar (the expanded width, as the shell's default).

import { describe, test, expect, jest } from '@jest/globals'
import { render } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SidebarProvider } from '@/core/contexts/sidebar-context'
import { BuilderEditorView } from '@/core/components/dashboard/block-editor/builder-editor-view'

jest.mock('uuid', () => ({ v4: () => 'uuid' }))
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn() } }))
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }))
jest.mock('next/link', () => ({ __esModule: true, default: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }))
jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
jest.mock('@/core/hooks/useSidebarState', () => ({ useSidebarState: () => ({ isCollapsed: true, setIsCollapsed: jest.fn(), toggleSidebar: jest.fn(), isLoading: false }) }))
jest.mock('@/core/lib/services/block.service', () => ({ BlockService: { getForScope: () => [] } }))
jest.mock('@/core/lib/test', () => ({ sel: (path: string) => path.split('.').pop() }))
// The panels around the header are not under test (and pull in the media library and the auth client)
jest.mock('@/core/components/dashboard/block-editor/block-picker', () => new Proxy({}, { get: () => () => null }))
jest.mock('@/core/components/dashboard/block-editor/block-canvas', () => new Proxy({}, { get: () => () => null }))
jest.mock('@/core/components/dashboard/block-editor/block-preview-canvas', () => new Proxy({}, { get: () => () => null }))
jest.mock('@/core/components/dashboard/block-editor/block-settings-panel', () => new Proxy({}, { get: () => () => null }))
jest.mock('@/core/components/dashboard/block-editor/batch-action-bar', () => new Proxy({}, { get: () => () => null }))
jest.mock('@/core/components/dashboard/block-editor/page-settings-panel', () => new Proxy({}, { get: () => () => null }))
jest.mock('@/core/components/dashboard/block-editor/entity-fields-sidebar', () => new Proxy({}, { get: () => () => null }))
jest.mock('@/core/components/dashboard/block-editor/config-panel', () => new Proxy({}, { get: () => () => null }))

const entityConfig = { name: 'pages', apiPath: 'pages', displayName: 'Pages', features: { enabled: true }, access: { basePath: '/' }, builder: { enabled: true } }

function renderBuilder(wrap: (node: React.ReactNode) => React.ReactNode = (node) => node) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      {wrap(<BuilderEditorView entitySlug="pages" entityConfig={entityConfig as never} mode="create" />)}
    </QueryClientProvider>
  )
  return (document.querySelector('[data-cy="container"]') ?? document.body.firstElementChild!.firstElementChild) as HTMLElement
}

describe('builder beside the sidebar', () => {
  test('opens without a SidebarProvider, beside an expanded sidebar', () => {
    const container = renderBuilder()
    expect(container.className).toContain('lg:left-64')
  })

  test('inside the shell it follows the sidebar state', () => {
    const container = renderBuilder((node) => <SidebarProvider>{node}</SidebarProvider>)
    expect(container.className).toContain('lg:left-16')
  })
})
