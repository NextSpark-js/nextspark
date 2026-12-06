/**
 * @jest-environment jsdom
 *
 * #684: the sample bars of the DevTools component gallery have the same height and opacity on the server and in the
 * browser, so React does not report a hydration mismatch in `pnpm dev`.
 */
import React from 'react'
import { render, cleanup } from '@testing-library/react'
import { ComponentGallery } from '../../../../src/components/superadmin/misc/ComponentGallery'

afterEach(cleanup)

const bars = (container: HTMLElement) =>
  Array.from(container.querySelectorAll<HTMLElement>('.bg-primary.rounded-sm.flex-1')).map((el) => el.getAttribute('style'))

describe('ComponentGallery sample bars (#684)', () => {
  it('renders the same bars on every render and does not call Math.random', () => {
    const random = jest.spyOn(Math, 'random')
    const first = render(<ComponentGallery />)
    const a = bars(first.container)
    first.unmount()
    const second = render(<ComponentGallery />)
    const b = bars(second.container)
    expect(a).toHaveLength(14)
    expect(b).toEqual(a)
    expect(random).not.toHaveBeenCalled()
    random.mockRestore()
  })
})
