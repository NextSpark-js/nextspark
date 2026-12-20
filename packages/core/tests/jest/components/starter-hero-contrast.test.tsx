/**
 * #623: the starter hero has a theme background when it has neither an image nor a color, so its text always
 * contrasts (it was white text on the page's own background).
 */
import React from 'react'
import { render } from '@testing-library/react'

jest.mock('@nextsparkjs/core/lib/base-path', () => ({ withBasePathIfInApp: (value: string) => value }))
jest.mock('@nextsparkjs/core/components/ui/button', () => ({ Button: ({ children, variant }: { children: React.ReactNode; variant?: string }) => <span data-variant={variant ?? 'default'}>{children}</span> }))

import { HeroBlock } from '../../../templates/projects/starter/blocks/hero/component'

const classesOf = (props: Record<string, unknown>) => {
  const { container } = render(<HeroBlock title="Hello" {...props} />)
  return (container.querySelector('[data-cy="block-hero"]') as HTMLElement).className.split(' ')
}

describe('hero contrast', () => {
  test('without an image or a color it brings the theme background, for light and for dark text', () => {
    expect(classesOf({})).toEqual(expect.arrayContaining(['bg-primary', 'text-primary-foreground']))
    expect(classesOf({})).not.toContain('text-white')
    expect(classesOf({ textColor: 'dark' })).toEqual(expect.arrayContaining(['bg-muted', 'text-foreground']))
    // a transparent color is no color
    const transparent = classesOf({ backgroundColor: 'transparent' })
    expect(transparent).toContain('bg-primary')
    expect(transparent).not.toContain('bg-transparent')
  })

  test('the button is not the color of the background it sits on', () => {
    const variantOf = (props: Record<string, unknown>) => render(<HeroBlock title="Hello" cta={{ text: 'Go', link: '/x', target: '_self' }} {...props} />).container.querySelector('[data-variant]')?.getAttribute('data-variant')
    expect(variantOf({})).toBe('secondary')
    expect(variantOf({ backgroundImage: '/uploads/hero.png' })).toBe('default')
  })

  test('with an image or a color it keeps the colors it had', () => {
    const image = classesOf({ backgroundImage: '/uploads/hero.png' })
    expect(image).toContain('text-white')
    expect(image).not.toContain('bg-primary')
    const gray = classesOf({ backgroundColor: 'gray-900' })
    expect(gray).toEqual(expect.arrayContaining(['text-white', 'bg-gray-900']))
    expect(gray).not.toContain('bg-primary')
  })
})
