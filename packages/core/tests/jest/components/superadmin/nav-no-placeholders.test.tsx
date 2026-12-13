/**
 * @jest-environment jsdom
 *
 * #712: the superadmin sidebar lists only pages that exist: no disabled "Soon" entries for Analytics and System Config.
 */
import React from 'react'
import { render } from '@testing-library/react'

jest.mock('next-intl', () => {
  const messages = require('../../../../src/messages/en/index').default
  const read = (namespace: string, key: string) =>
    `${namespace}.${key}`.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), messages)
  return {
    useLocale: () => 'en',
    useTranslations: (namespace: string) => (key: string) => {
      const value = read(namespace, key)
      if (typeof value !== 'string') throw new Error(`missing ${namespace}.${key}`)
      return value
    },
  }
})
jest.mock('next/navigation', () => ({ usePathname: () => '/superadmin' }))
jest.mock('@nextsparkjs/core/lib/auth-client', () => ({ useSession: () => ({ data: { user: { id: 'viewer', role: 'superadmin' } } }) }))
jest.mock('next/link', () => ({ __esModule: true, default: ({ href, children, ...rest }: React.ComponentProps<'a'>) => <a href={href as string} {...rest}>{children}</a> }))

import { SuperadminNavItems } from '@/core/components/superadmin/layouts/SuperadminNav'
import en from '@/core/messages/en/index'

test('every entry of the superadmin sidebar is a link, none is a disabled placeholder', () => {
  const { container } = render(<SuperadminNavItems />)
  const hrefs = [...container.querySelectorAll('a')].map(a => a.getAttribute('href'))
  expect(hrefs).toEqual(expect.arrayContaining(['/superadmin', '/superadmin/users', '/superadmin/subscriptions']))
  expect(hrefs).not.toContain('/superadmin/analytics')
  expect(hrefs).not.toContain('/superadmin/config')
  expect(container.textContent).not.toMatch(/soon/i)
  expect(JSON.stringify(en.superadmin.sidebar)).not.toMatch(/coming soon/i)
})
