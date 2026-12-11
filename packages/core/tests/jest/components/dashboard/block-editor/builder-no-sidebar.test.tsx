/**
 * @jest-environment jsdom
 */

// #591: a dashboard layout of the project that replaces DashboardShell has no SidebarProvider; the builder must open there
// beside the sidebar (the expanded width, as the shell's default).

import { describe, test, expect, jest } from '@jest/globals'
import { render } from '@testing-library/react'
import { BLOCK_EDITOR_SELECTORS } from '@/core/lib/selectors/domains/block-editor.selectors'
import fs from 'fs'
import path from 'path'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SidebarProvider } from '@/core/contexts/sidebar-context'
import { BuilderEditorView } from '@/core/components/dashboard/block-editor/builder-editor-view'

jest.mock('@/core/contexts/TeamContext', () => ({ useOptionalTeamContext: () => undefined }))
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

// #707: at 375 px the header's three groups did not fit on one line and Save ended off screen. The wrapping lives in
// styles/utilities.css, keyed on the header's data-cy attributes (the component's classes, and its JS, stay as they were).
describe('builder header wraps through utilities.css', () => {
  const css = fs.readFileSync(path.join(__dirname, '../../../../../styles/utilities.css'), 'utf8')

  test('the rules exist for the data-cy values the component emits', () => {
    for (const rule of [
      '[data-cy=builder-header]{height:auto;min-height:4rem;display:grid;grid-template-columns:minmax(0,1fr)}',
      '[data-cy=builder-header]>div{height:auto;flex-wrap:wrap;gap:.5rem .75rem;padding-block:.25rem}',
      '[data-cy=builder-header]>div>*{flex:1 1 auto;min-width:0}',
      '[data-cy=builder-header]>div>:nth-child(2){flex-grow:0}',
      '[data-cy=builder-title-wrapper]{min-width:0}',
      '@media not (min-width:40rem){[data-cy=builder-status-label]{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}}',
      '@media (min-width:80rem){[data-cy=builder-header]>div>:not(:nth-child(2)){flex-basis:0%;min-width:auto}}',
    ]) expect(css).toContain(rule)
    expect([BLOCK_EDITOR_SELECTORS.header.container, BLOCK_EDITOR_SELECTORS.header.titleWrapper, BLOCK_EDITOR_SELECTORS.header.statusLabel]).toEqual(['builder-header', 'builder-title-wrapper', 'builder-status-label'])
  })

  test('the header is still the element the rules target: a row of three groups, tabs second', () => {
    renderBuilder()
    const header = document.querySelector('header') as HTMLElement
    const row = header.firstElementChild as HTMLElement
    expect(row.children).toHaveLength(3)
    expect(row.children[1].querySelector('[data-cy="viewToggle"]')).not.toBeNull()
    expect(row.children[2].querySelector('[data-cy="saveButton"]')).not.toBeNull()
    expect(row.children[2].querySelector('[data-cy="statusLabel"]')).not.toBeNull()
  })
})
