/**
 * @jest-environment jsdom
 *
 * #672: the categories of the matrix are keyed, so React has no "unique key" warning for the TableBody. React warns
 * once per component, so this lives in its own file where nothing rendered the matrix before.
 */
import React from 'react'
import { render } from '@testing-library/react'

const permissions = [
  { id: 'teams.invite', label: 'Invite', description: 'd', category: 'Team', source: 'core', roles: ['owner'] },
  { id: 'media.read', label: 'View media', description: 'd', category: 'Media', source: 'core', roles: ['owner'] },
]
jest.mock('../../../src/lib/services/permission.service', () => ({
  PermissionService: {
    getMatrix: () => ({ permissions, matrix: Object.fromEntries(permissions.map(p => [p.id, { owner: true }])), roles: ['owner'] }),
    getCategories: () => [...new Set(permissions.map(p => p.category))],
  },
}))
jest.mock('next-intl', () => ({ useTranslations: () => Object.assign((key: string) => key, { has: () => false }) }))

import { PermissionsMatrix } from '../../../src/components/permissions/PermissionsMatrix'

test('renders the categories without a React key warning', () => {
  const error = jest.spyOn(console, 'error').mockImplementation(() => {})
  try {
    render(<PermissionsMatrix />)
    expect(error.mock.calls.map(args => String(args[0]))).toEqual([])
  } finally {
    error.mockRestore()
  }
})
