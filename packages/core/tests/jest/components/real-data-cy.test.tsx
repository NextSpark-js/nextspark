/**
 * @jest-environment jsdom
 *
 * #651: the data-cy of the elements #635 and #640 changed, rendered with the real `sel()` of the selector registry (the
 * other tests of these components replace it with a stub that echoes the path, which cannot tell a valid selector from
 * an `INVALID_SELECTOR_*` one). Each assertion is the final attribute value.
 */
import { render } from '@testing-library/react'

jest.mock('next-intl', () => ({ useLocale: () => 'en', useTranslations: () => (key: string) => key }))
jest.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams('token=t'), useRouter: () => ({ push: jest.fn() }) }))
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href, ...props }: { children: React.ReactNode; href: string }) => <a href={href} {...props}>{children}</a> }))
jest.mock('@nextsparkjs/core/hooks/useAuth', () => ({ useAuthActions: () => ({ updatePassword: jest.fn() }) }))
jest.mock('@dnd-kit/sortable', () => ({
  useSortable: () => ({ attributes: {}, listeners: {}, setNodeRef: () => {}, transform: null, transition: null, isDragging: false }),
}))
jest.mock('@dnd-kit/utilities', () => ({ CSS: { Transform: { toString: () => '' } } }))
jest.mock('@nextsparkjs/registries/block-registry', () => ({
  BLOCK_REGISTRY: { 'hero-section': { name: 'Hero Section', slug: 'hero-section', category: 'hero', description: 'Hero' } },
}))
jest.mock('@/core/lib/services/block.service', () => ({ BlockService: { get: () => ({ name: 'Hero', icon: 'Layout' }) } }))
jest.mock('@/core/hooks/useLocalizedText', () => ({ useLocalizedText: () => (value: unknown) => String(value) }))
jest.mock('@/core/components/ui/dynamic-icon', () => ({ DynamicIcon: () => null }))

import { FloatingBlockToolbar } from '@/core/components/dashboard/block-editor/floating-block-toolbar'
import { TreeViewNode } from '@/core/components/dashboard/block-editor/tree-view-node'
import { BatchActionBar } from '@/core/components/dashboard/block-editor/batch-action-bar'
import { MediaList } from '@/core/components/media/MediaList'
import ResetPasswordPage from '@/app/(auth)/reset-password/page'
import VerifyEmailPage from '@/app/(auth)/verify-email/page'

const cyOf = (container: HTMLElement) => Array.from(container.querySelectorAll('[data-cy]')).map(el => el.getAttribute('data-cy') as string)

test('the copy and the duplicate buttons of a block toolbar are distinct (#635)', () => {
  const { container } = render(<FloatingBlockToolbar blockId="b1" blockSlug="hero-section" isVisible onDuplicate={() => {}} onRemove={() => {}} />)
  const cys = cyOf(container)
  expect(cys).toEqual(expect.arrayContaining(['floating-toolbar-copy-b1', 'floating-toolbar-duplicate-b1']))
  expect(new Set(cys).size).toBe(cys.length)
  expect(cys.join()).not.toContain('INVALID_SELECTOR')
})

test('the checkbox, copy, duplicate and remove buttons of a tree node add a suffix to the node selector (#640)', () => {
  const block = { id: 'b1', blockSlug: 'hero-section', props: {} }
  const { container } = render(<TreeViewNode block={block as never} isSelected={false} isMultiSelect onSelect={() => {}} onCopy={() => {}} onDuplicate={() => {}} onRemove={() => {}} />)
  const cys = cyOf(container)
  const node = cys.find(cy => /^builder-tree-node/.test(cy) && !/-(checkbox|copy|duplicate|remove)$/.test(cy) && cy.endsWith('b1'))
  expect(node).toBeDefined()
  expect(cys).toEqual(expect.arrayContaining([`${node}-checkbox`, `${node}-copy`, `${node}-duplicate`, `${node}-remove`]))
  expect(cys.join()).not.toContain('INVALID_SELECTOR')
})

test('the batch action bar keeps the selectors of its buttons (#640)', () => {
  const { container } = render(<BatchActionBar selectedCount={2} onCopy={() => {}} onDuplicate={() => {}} onDelete={() => {}} onClearSelection={() => {}} clipboardCount={1} onPaste={() => {}} />)
  expect(cyOf(container)).toEqual(['builder-batch-bar', 'builder-batch-bar-count', 'builder-batch-bar-copy', 'builder-batch-bar-paste', 'builder-batch-bar-duplicate', 'builder-batch-bar-delete', 'builder-batch-bar-deselect'])
})

test('the checkbox of a media list row is the registry media checkbox (#640)', () => {
  const media = { id: 'm1', filename: 'a.png', originalFilename: 'a.png', url: '/a.png', mimeType: 'image/png', size: 10, createdAt: '2026-01-01T00:00:00Z', alt: '', title: '' }
  const { container } = render(<MediaList items={[media as never]} isLoading={false} selectedIds={new Set()} onSelect={() => {}} mode="multiple" />)
  const cys = cyOf(container)
  expect(cys).toContain('media-checkbox-m1')
  expect(cys.join()).not.toContain('INVALID_SELECTOR')
})

test('the reset-password page uses the registry selectors of the auth POM (#640)', () => {
  const { container } = render(<ResetPasswordPage />)
  const cys = cyOf(container)
  expect(cys.join()).not.toContain('INVALID_SELECTOR')
  expect(cys).toEqual(expect.arrayContaining(['reset-password-password', 'reset-password-confirm', 'reset-password-submit', 'reset-password-back']))
})

test('the verify-email page uses the registry selectors of the auth POM (#640)', () => {
  global.fetch = jest.fn(() => new Promise(() => {})) as unknown as typeof fetch
  const { container } = render(<VerifyEmailPage />)
  const cys = cyOf(container)
  expect(cys.join()).not.toContain('INVALID_SELECTOR')
  expect(cys.length).toBeGreaterThan(0)
})
