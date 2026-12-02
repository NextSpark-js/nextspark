/**
 * #599: the "upgrade" button of a feature placeholder links to the billing page, and only when the app serves it.
 * `/dashboard/settings/pricing` is no page of core, and with `features.billing: false` there is no billing page either.
 */
import React from 'react'
import { render } from '@testing-library/react'

let flags = { billing: true, superadmin: true }
jest.mock('@nextsparkjs/registries/features', () => ({ get FEATURES() { return flags } }))
jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))

import { FeaturePlaceholder } from '../../../../src/components/billing/FeaturePlaceholder'

const renderPlaceholder = () => render(<FeaturePlaceholder feature="webhooks" icon={<span />} benefits={['one']} />)
const upgrade = (container: HTMLElement) => container.querySelector('[data-cy="placeholder-upgrade-btn"]')

afterEach(() => { flags = { billing: true, superadmin: true } })

test('billing on: the button links to the billing page', () => {
  const { container } = renderPlaceholder()
  expect(upgrade(container)?.closest('a')).toHaveAttribute('href', '/dashboard/settings/billing')
})

test('billing off: no link at all, the benefits are still listed', () => {
  flags = { billing: false, superadmin: true }
  const { container } = renderPlaceholder()
  expect(upgrade(container)).toBeNull()
  expect(container.querySelector('a')).toBeNull()
  expect(container.textContent).toContain('one')
})
