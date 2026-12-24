/**
 * The requirements under a new password said met or not met with the theme's primary and secondary, which swap in the dark
 * theme (primary is near-white): the met label became a white pill and the unmet one white text. The text now takes the
 * normal color of the badge, and the only signal beyond the icon's shape is the green of a met requirement's icon.
 */
import { render, screen } from '@testing-library/react'
import { PasswordInput } from '@/core/components/ui/password-input'

const labels = { minChars: '8+ chars', uppercase: 'Upper', lowercase: 'Lower', number: 'Number' }
const badge = (text: string) => screen.getByText(text) as HTMLElement // the Badge is the element that holds the text
const icon = (text: string) => badge(text).querySelector('svg') as SVGElement

it('shows nothing until there is a password', () => {
  render(<PasswordInput showRequirements password="" requirementLabels={labels} />)
  expect(screen.queryByText('Upper')).toBeNull()
})

it('marks a met requirement with a check in green and an unmet one with a cross, the only signals besides the text', () => {
  render(<PasswordInput showRequirements password="Abcdefg" requirementLabels={labels} />)

  expect(icon('Upper').getAttribute('class')).toMatch(/lucide-circle-check/)
  expect(icon('Upper').getAttribute('class')).toMatch(/\btext-green-700\b/)
  expect(icon('Lower').getAttribute('class')).toMatch(/lucide-circle-check/)

  expect(icon('8+ chars').getAttribute('class')).toMatch(/lucide-circle-x/)
  expect(icon('8+ chars').getAttribute('class')).not.toMatch(/green/)
  expect(icon('Number').getAttribute('class')).toMatch(/lucide-circle-x/)
})

it.each(['Upper', 'Lower', '8+ chars', 'Number'])('does not take the theme\'s primary or secondary for "%s"', text => {
  render(<PasswordInput showRequirements password="Abcdefg" requirementLabels={labels} />)
  expect(badge(text).className).not.toMatch(/(bg|text)-(primary|secondary)/)
  expect(badge(text).className).toMatch(/\btext-foreground\b/) // the outline variant: the normal color
})
