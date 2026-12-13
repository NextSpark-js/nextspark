/**
 * Team mode question. The roles follow from the mode (see `rolesFor` in ../defaults.ts).
 */

import { select } from '@inquirer/prompts'
import { showSection, showInfo } from '../banner.js'
import type { TeamMode } from '../types.js'
import { DEFAULT_TEAM_MODE } from '../defaults.js'

const TEAM_MODE_OPTIONS = [
  {
    name: 'Multi-tenant (Multiple teams, team switching)',
    value: 'multi-tenant' as TeamMode,
    description: 'Users can create and join multiple teams. Perfect for CRM, project management, or collaboration tools.',
  },
  {
    name: 'Single-tenant (One organization, no switching)',
    value: 'single-tenant' as TeamMode,
    description: 'All users belong to one organization. Ideal for internal tools or company-specific applications.',
  },
  {
    name: 'Single-user (Personal app, no teams)',
    value: 'single-user' as TeamMode,
    description: 'Individual user accounts without team features. Perfect for personal dashboards or blogs.',
  },
]

export async function promptTeamConfig(step: number, total: number, defaultMode: TeamMode = DEFAULT_TEAM_MODE): Promise<TeamMode> {
  showSection('Team mode', step, total)

  const teamMode = await select({
    message: 'What team mode do you need?',
    choices: TEAM_MODE_OPTIONS,
    default: defaultMode,
  })

  const selected = TEAM_MODE_OPTIONS.find(o => o.value === teamMode)
  if (selected) showInfo(selected.description)
  showInfo('You can add custom roles later by editing app.config.ts')

  return teamMode
}
