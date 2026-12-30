/**
 * The value of a team field (name, description) sits in a flex row beside the edit button. A flex child does not shrink
 * below its content unless it has min-w-0, so a long name with no spaces pushed the button out of the card. jsdom has no
 * layout, so the test reads the classes that do it.
 */
import React from 'react'
import { render, screen } from '@testing-library/react'

jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
jest.mock('@/core/hooks/useTeamUpdate', () => ({ useTeamUpdate: () => ({ mutateAsync: jest.fn(), isPending: false, error: null }) }))

import { InlineEditableField } from '@/core/components/teams/InlineEditableField'

const LONG_NAME = 'NombreSinEspaciosNombreSinEspaciosNombreSinEspacios'

it.each(['name', 'description'] as const)('lets the %s shrink inside its row and wrap, so the edit button stays in the card', fieldType => {
  render(<InlineEditableField value={LONG_NAME} fieldType={fieldType} teamId="t1" />)
  const value = screen.getByText(LONG_NAME)
  expect(value.className).toContain('min-w-0')
  expect(value.className).toContain('flex-1')
  expect(value.className).toContain('break-words')
  expect(screen.getByRole('button').parentElement).toBe(value.parentElement) // the button is a sibling in the same flex row
})

it('shows the edit button on a touch screen and with the keyboard, not only under the mouse', () => {
  render(<InlineEditableField value="Team" fieldType="name" teamId="t1" />)
  const classes = screen.getByRole('button').className
  for (const shown of ['group-hover:opacity-100', 'focus-visible:opacity-100', 'pointer-coarse:opacity-100']) expect(classes).toContain(shown)
})
