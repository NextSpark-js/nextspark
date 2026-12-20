/**
 * The skeleton of an entity's detail page is never wider than a phone's screen (#681). Its header had the icon, a 256 px
 * title and two buttons in one row, which measured 528 px at 375 px while the page loaded. jsdom has no layout, so the test
 * reads the classes that keep the header inside the screen: the actions stack under the title below `sm`, and the title
 * and the icon give way instead of pushing the row wider.
 */
import { render } from '@testing-library/react'
import { SkeletonDetailHeader } from '../../../../src/components/ui/skeleton-detail'

test('the header stacks its actions under the title on a phone', () => {
  const { container } = render(<SkeletonDetailHeader />)
  const classes = (container.firstElementChild as HTMLElement).className.split(/\s+/)
  expect(classes).toEqual(expect.arrayContaining(['flex-col', 'sm:flex-row']))
})

test('the title skeleton is capped by its line, and the icon does not shrink', () => {
  const { container } = render(<SkeletonDetailHeader />)
  const title = Array.from(container.querySelectorAll('.w-64'))
  expect(title).toHaveLength(1)
  expect(title[0].className).toContain('max-w-full')
  expect(container.querySelector('.w-12')?.className).toContain('shrink-0')
})
