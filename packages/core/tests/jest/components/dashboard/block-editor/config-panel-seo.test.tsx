/**
 * @jest-environment jsdom
 */

// #613: the SEO section of the settings panel has "hide from search engines" and "don't follow links"

import { describe, test, expect, jest } from '@jest/globals'
import { render, screen, fireEvent } from '@testing-library/react'
import { ConfigPanel } from '@/core/components/dashboard/block-editor/config-panel'

jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
jest.mock('@/core/lib/test', () => ({ sel: (path: string) => path.split('.').pop() }))
jest.mock('@/core/hooks/useTaxonomyOptions', () => ({ useTaxonomyOptions: () => ({ data: undefined, isLoading: false }) }))
jest.mock('@/core/components/ui/simple-relation-select', () => ({ SimpleRelationSelect: () => null }))

const panel = (builder: Record<string, unknown>, entityFields: Record<string, unknown>, hiddenFields?: string[]) => {
  const onEntityFieldChange = jest.fn()
  render(
    <ConfigPanel
      entityConfig={{ builder: { enabled: true, ...builder } } as never}
      entityFields={entityFields}
      hiddenFields={hiddenFields}
      onEntityFieldChange={onEntityFieldChange}
      pageSettings={{ seo: {}, customFields: [] }}
      onPageSettingsChange={jest.fn()}
    />
  )
  return onEntityFieldChange
}

describe('ConfigPanel SEO columns', () => {
  test('shows the stored columns, and editing one reports that column', () => {
    const change = panel({}, { noindex: true, nofollow: null, seoTitle: 'T' })
    const noindex = screen.getByRole('checkbox', { name: 'seo.noindex' })
    const nofollow = screen.getByRole('checkbox', { name: 'seo.nofollow' })
    expect(noindex).toBeChecked()
    expect(nofollow).not.toBeChecked()
    expect(screen.getByLabelText('seo.metaTitle')).toHaveValue('T')

    fireEvent.click(nofollow)
    expect(change).toHaveBeenLastCalledWith('nofollow', true)
    fireEvent.click(noindex)
    expect(change).toHaveBeenLastCalledWith('noindex', false)
    fireEvent.change(screen.getByLabelText('seo.metaDescription'), { target: { value: 'D' } })
    expect(change).toHaveBeenLastCalledWith('seoDescription', 'D')
  })

  test('an entity without the SEO panel has neither', () => {
    panel({ seo: false }, {})
    expect(screen.queryByRole('checkbox', { name: 'seo.noindex' })).toBeNull()
  })

  test('a column hidden from the role is not shown (#671)', () => {
    panel({}, { seoTitle: 'T' }, ['seoDescription', 'nofollow'])
    expect(screen.getByLabelText('seo.metaTitle')).toBeTruthy()
    expect(screen.queryByLabelText('seo.metaDescription')).toBeNull()
    expect(screen.getByRole('checkbox', { name: 'seo.noindex' })).toBeTruthy()
    expect(screen.queryByRole('checkbox', { name: 'seo.nofollow' })).toBeNull()
  })
})
