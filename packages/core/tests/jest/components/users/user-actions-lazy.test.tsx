/**
 * The dropdown of the user actions menu and the confirmation dialog are not part of the first load of the pages that list
 * users or show one: the menu is its button until it is reached, the dropdown loads then, and the dialog loads when the
 * menu opens (#589). A static import of either puts them back in the route chunk.
 */
import React from 'react'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const SRC = path.join(__dirname, '../../../../src')
const read = (file: string) => readFileSync(path.join(SRC, file), 'utf8')
const staticImports = (source: string) => [...source.matchAll(/^import\s(?!type\b)[^;]*?\sfrom\s+['"]([^'"]+)['"]/gm)].map(m => m[1])

describe('what the first load of the user pages does not import', () => {
  test.each([
    'components/users/tables/UserActions.tsx',
    'components/users/tables/SuperAdminsTable.tsx',
    'components/users/tables/LazyMenu.tsx',
    'components/users/tables/UsersTable.tsx',
    'routes/superadmin/users/[userId]/page.tsx',
    'routes/superadmin/users/page.tsx',
  ])('%s has no static import of the dropdown or the user actions dialog', (file) => {
    const specs = staticImports(read(file))
    expect(specs.filter(spec => /dropdown-menu|UserActionsMenuContent|UserActionsDialog|SuperAdminActionsMenu/.test(spec))).toEqual([])
  })

  test('UserActions loads both through import()', () => {
    const source = read('components/users/tables/UserActions.tsx')
    expect(source).toMatch(/import\(['"]\.\/UserActionsMenuContent['"]\)/)
    expect(source).toMatch(/import\(['"]\.\/UserActionsDialog['"]\)/)
  })

  test('the superadmins table loads its row menu through import()', () => {
    expect(read('components/users/tables/SuperAdminsTable.tsx')).toMatch(/import\(['"]\.\/SuperAdminActionsMenu['"]\)/)
  })

  // A lazy module that reaches the Radix dropdown or dialog before the shared UI bundle makes Turbopack split modules that
  // every public and dashboard page shares (+230 B gzip on the public pages): Button goes first
  test.each([
    ['components/users/tables/UserActionsMenuContent.tsx', '../../ui/dropdown-menu'],
    ['components/users/tables/SuperAdminActionsMenu.tsx', '../../ui/dropdown-menu'],
    ['components/users/tables/UserActionsDialog.tsx', '../../ui/dialog'],
  ])('%s imports the Button before %s', (file, radix) => {
    const specs = staticImports(read(file))
    expect(specs.indexOf('../../ui/button')).toBeGreaterThanOrEqual(0)
    expect(specs.indexOf('../../ui/button')).toBeLessThan(specs.indexOf(radix))
  })
})

describe('lazyMenu', () => {
  it('tries a failed load again on the next reach', async () => {
    const { lazyMenu } = jest.requireActual('@/core/components/users/tables/LazyMenu')
    const Menu = () => null
    const importer = jest.fn().mockRejectedValueOnce(new Error('chunk')).mockResolvedValueOnce(Menu)
    const menu = lazyMenu(importer)
    await expect(menu.load()).rejects.toThrow('chunk')
    await menu.load()
    expect(menu.loaded()).toBe(Menu)
    expect(importer).toHaveBeenCalledTimes(2)
  })
})

const mockMutate = jest.fn()
jest.mock('@/core/lib/auth-client', () => ({ useSession: () => ({ data: { user: { id: 'viewer', role: 'developer' } }, isPending: false }) }))
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }))
jest.mock('next-intl', () => jest.requireActual('../../__mocks__/next-intl.js'))
jest.mock('@tanstack/react-query', () => ({ useMutation: () => ({ mutate: mockMutate, isPending: false }), useQueryClient: () => ({ invalidateQueries: jest.fn() }) }))
jest.mock('@/core/hooks/useToast', () => ({ useToast: () => ({ toast: jest.fn() }) }))
jest.mock('@/core/lib/role-helpers', () => ({ useRoleTranslations: () => (r: string) => `<${r}>` }))
jest.mock('@/core/components/ui/dropdown-menu', () => {
  const Pass = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>
  const Item = ({ children, onClick }: { children?: React.ReactNode; onClick?: () => void }) => <div role="menuitem" onClick={onClick}>{children}</div>
  const rest = ['DropdownMenu', 'DropdownMenuContent', 'DropdownMenuLabel', 'DropdownMenuSeparator', 'DropdownMenuTrigger',
    'DropdownMenuSub', 'DropdownMenuSubTrigger', 'DropdownMenuSubContent', 'DropdownMenuRadioGroup', 'DropdownMenuRadioItem']
  return { DropdownMenuItem: Item, ...Object.fromEntries(rest.map(name => [name, Pass])) }
})

import { UsersTable } from '@/core/components/users/tables/UsersTable'

const member = { id: 'm', email: 'm@x', firstName: 'Blake', lastName: 'Burton', fullName: 'Blake Burton', role: 'member', emailVerified: false, createdAt: '2026-10-13T00:00:00Z', updatedAt: '2026-10-13T00:00:00Z' }

it('a row has only its button until it is clicked; then the menu opens, and an item opens the dialog', async () => {
  render(<UsersTable users={[member] as never} />)
  expect(screen.queryByRole('menuitem')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Open menu' }))
  fireEvent.click(await screen.findByText('Verify Email'))
  expect(mockMutate).not.toHaveBeenCalled()
  expect(await screen.findByRole('dialog')).toBeInTheDocument()
})

describe('LazyMenu when the module does not load (#609)', () => {
  const { LazyMenu, lazyMenu } = jest.requireActual('@/core/components/users/tables/LazyMenu')
  const Menu = ({ defaultOpen }: { defaultOpen?: boolean }) => <div data-testid="menu" data-open={String(!!defaultOpen)} />
  const button = () => screen.getByRole('button', { name: 'Open menu' })
  const mount = (importer: () => Promise<unknown>) => render(<LazyMenu menu={lazyMenu(importer)} props={{}} label="Open menu" />)

  it('a click shows progress until the menu is in, then opens it', async () => {
    let resolve!: (c: unknown) => void
    mount(() => new Promise((r) => { resolve = r }))
    expect(button()).not.toHaveAttribute('aria-busy')
    fireEvent.click(button())
    expect(button()).toHaveAttribute('aria-busy', 'true')
    expect(button().querySelector('.animate-spin')).not.toBeNull()
    resolve(Menu)
    expect((await screen.findByTestId('menu')).dataset.open).toBe('true')
  })

  it('a click whose import fails leaves the button, and the next click loads and opens the menu', async () => {
    const importer = jest.fn().mockRejectedValueOnce(new Error('chunk')).mockResolvedValueOnce(Menu)
    mount(importer)
    fireEvent.click(button())
    await waitFor(() => expect(button()).not.toHaveAttribute('aria-busy'))
    expect(screen.queryByTestId('menu')).toBeNull()
    fireEvent.click(button())
    expect((await screen.findByTestId('menu')).dataset.open).toBe('true')
    expect(importer).toHaveBeenCalledTimes(2)
  })

  it('a hover after a failed click does not open the menu by itself', async () => {
    const importer = jest.fn().mockRejectedValueOnce(new Error('chunk')).mockResolvedValueOnce(Menu)
    mount(importer)
    fireEvent.click(button())
    await waitFor(() => expect(button()).not.toHaveAttribute('aria-busy'))
    fireEvent.pointerEnter(button())
    expect((await screen.findByTestId('menu')).dataset.open).toBe('false')
  })
})
