/**
 * The confirmation dialog of the user actions loads when an action is picked (#589). If that module does not load, the
 * pick is forgotten with an error toast, so nothing stays asked behind a dialog that never comes, and the next pick works (#609).
 */
import React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const mockToast = jest.fn()
const mockMutate = jest.fn()
let dialogLoads = 0
jest.mock('@/core/lib/auth-client', () => ({ useSession: () => ({ data: { user: { id: 'viewer', role: 'developer' } }, isPending: false }) }))
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }))
jest.mock('next-intl', () => jest.requireActual('../../__mocks__/next-intl.js'))
jest.mock('@tanstack/react-query', () => ({ useMutation: () => ({ mutate: mockMutate, isPending: false }), useQueryClient: () => ({ invalidateQueries: jest.fn() }) }))
jest.mock('@/core/hooks/useToast', () => ({ useToast: () => ({ toast: mockToast }) }))
jest.mock('@/core/lib/role-helpers', () => ({ useRoleTranslations: () => (r: string) => `<${r}>` }))
jest.mock('@/core/components/users/tables/UserActionsDialog', () => {
  // the first two loads fail (a chunk that is gone after a deploy): the one the open menu preloads, then the pick's own
  if (++dialogLoads <= 2) throw new Error('chunk')
  return { UserActionsDialog: () => <div role="dialog" /> }
})
jest.mock('@/core/components/ui/dropdown-menu', () => {
  const Pass = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>
  const Item = ({ children, onClick }: { children?: React.ReactNode; onClick?: () => void }) => <div role="menuitem" onClick={onClick}>{children}</div>
  const rest = ['DropdownMenu', 'DropdownMenuContent', 'DropdownMenuLabel', 'DropdownMenuSeparator', 'DropdownMenuTrigger',
    'DropdownMenuSub', 'DropdownMenuSubTrigger', 'DropdownMenuSubContent', 'DropdownMenuRadioGroup', 'DropdownMenuRadioItem']
  return { DropdownMenuItem: Item, ...Object.fromEntries(rest.map(name => [name, Pass])) }
})

import { UsersTable } from '@/core/components/users/tables/UsersTable'

const member = { id: 'm', email: 'm@x', firstName: 'Blake', lastName: 'Burton', fullName: 'Blake Burton', role: 'member', emailVerified: false, createdAt: '2026-10-13T00:00:00Z', updatedAt: '2026-10-13T00:00:00Z' }

it('a dialog that does not load shows an error and mutates nothing; the next pick shows the dialog', async () => {
  render(<UsersTable users={[member] as never} />)
  fireEvent.click(screen.getByRole('button', { name: 'Open menu' }))
  fireEvent.click(await screen.findByText('Verify Email'))
  await waitFor(() => expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'destructive' })))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(mockMutate).not.toHaveBeenCalled()

  fireEvent.click(screen.getByText('Verify Email'))
  expect(await screen.findByRole('dialog')).toBeInTheDocument()
})
