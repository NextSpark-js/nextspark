/**
 * @jest-environment jsdom
 *
 * #591: the crm dashboard layout replaces core's DashboardShell, so it tells core's components that sit beside the sidebar
 * (the block editor) that its sidebar rests collapsed (4rem), not at the default 16rem.
 */
import { render, screen } from '@testing-library/react'
import { useSidebar } from '@/core/contexts/sidebar-context'

// the provider of the shell is not under test (and pulls in the auth client)
jest.mock('@/core/hooks/useSidebarState', () => ({ useSidebarState: () => ({}) }))
jest.mock('@/templates/shared/CRMSidebar', () => ({ CRMSidebar: () => null }))
jest.mock('@/templates/shared/CRMTopBar', () => ({ CRMTopBar: () => null }))
jest.mock('@/templates/shared/CRMMobileNav', () => ({ CRMMobileNav: () => null }))

import CRMDashboardLayout from '../../../templates/projects/crm/templates/shared/CRMDashboardLayout'

function Probe() {
  return <span data-testid="probe">{String(useSidebar().isCollapsed)}</span>
}

describe('crm dashboard layout and core sidebar state', () => {
  test('its children read a collapsed sidebar', () => {
    render(<CRMDashboardLayout><Probe /></CRMDashboardLayout>)
    expect(screen.getByTestId('probe').textContent).toBe('true')
  })
})
