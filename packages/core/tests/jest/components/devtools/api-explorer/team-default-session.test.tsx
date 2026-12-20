/**
 * @jest-environment jsdom
 *
 * #600: the API Explorer opened as the first page of a session (nothing in localStorage yet) by a user with two
 * teams sent its first request with no team. The team the team provider chose is the session's active team.
 */
import React from 'react'
import { render, cleanup } from '@testing-library/react'

jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))

const panelProps: { current: Record<string, unknown> } = { current: {} }
const provider: { current: { currentTeam: { id: string } | null } | undefined } = { current: undefined }

jest.mock('../../../../../src/components/devtools/api-explorer/ApiEndpointsSidebar', () => ({ ApiEndpointsSidebar: () => null }))
jest.mock('../../../../../src/components/devtools/api-explorer/PanelDivider', () => ({ PanelDivider: () => null }))
jest.mock('../../../../../src/components/devtools/api-explorer/ApiRequestPanel', () => ({
  ApiRequestPanel: (props: Record<string, unknown>) => ((panelProps.current = props), null),
}))
jest.mock('../../../../../src/components/devtools/api-explorer/ApiResponsePanel', () => ({ ApiResponsePanel: () => null }))
jest.mock('../../../../../src/components/devtools/api-tester/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ status: 'idle', response: null, error: null, execute: jest.fn(), cancel: jest.fn(), reset: jest.fn() }),
}))
jest.mock('../../../../../src/hooks/useApiExplorerNavigation', () => ({
  useApiExplorerNavigation: () => ({ selectedMethod: 'GET', selectedPath: '/api/v1/things', navigateToEndpoint: jest.fn() }),
}))
jest.mock('../../../../../src/hooks/teams', () => ({
  useUserTeams: () => ({ teams: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], isLoading: false }),
}))
jest.mock('../../../../../src/contexts/TeamContext', () => ({ useOptionalTeamContext: () => provider.current }))
jest.mock('../../../../../src/lib/services/api-presets.service', () => ({ ApiPresetsService: { getByEndpoint: () => undefined } }))
jest.mock('../../../../../src/lib/services/api-docs.service', () => ({ ApiDocsService: { getByEndpoint: () => undefined } }))

import { ApiExplorer } from '../../../../../src/components/devtools/api-explorer/ApiExplorer'

const PREFIX = 'nextspark:apiExplorer:'
const routes = { core: [{ path: '/api/v1/things', methods: ['GET'] }], entity: [], theme: [], plugin: [] } as never

beforeAll(() => {
  window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as never
})
beforeEach(() => {
  localStorage.clear()
  provider.current = undefined
})
afterEach(cleanup)

describe('ApiExplorer default team with several teams', () => {
  test('first page of the session: the team the provider chose is selected', () => {
    provider.current = { currentTeam: { id: 'b' } }
    render(<ApiExplorer routes={routes} />)
    expect(panelProps.current.selectedTeamId).toBe('b')
  })

  test('the provider chooses after the explorer mounted: the team is selected when it does', () => {
    provider.current = { currentTeam: null }
    const view = render(<ApiExplorer routes={routes} />)
    expect(panelProps.current.selectedTeamId).toBeNull()
    provider.current = { currentTeam: { id: 'a' } }
    view.rerender(<ApiExplorer routes={routes} />)
    expect(panelProps.current.selectedTeamId).toBe('a')
  })

  test('cross-team mode saved: the team of the provider is not applied, no team stays a choice', () => {
    localStorage.setItem(PREFIX + 'bypassMode', 'true')
    provider.current = { currentTeam: { id: 'b' } }
    render(<ApiExplorer routes={routes} />)
    expect(panelProps.current.selectedTeamId).toBeNull()
  })

  test('the team the dashboard had active still wins, and with no provider nothing is guessed', () => {
    localStorage.setItem('activeTeamId', 'a')
    provider.current = { currentTeam: { id: 'b' } }
    render(<ApiExplorer routes={routes} />)
    expect(panelProps.current.selectedTeamId).toBe('a')
    cleanup(); localStorage.clear(); provider.current = undefined
    render(<ApiExplorer routes={routes} />)
    expect(panelProps.current.selectedTeamId).toBeNull()
  })
})
