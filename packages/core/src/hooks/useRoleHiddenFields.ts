'use client'

import { useOptionalTeamContext } from '../contexts/TeamContext'

/**
 * The fields `access.fieldVisibility` of an entity config hides from the caller's role in the current team (#671, #677).
 * A create has no stored record to tell which fields the API leaves out, so the create forms (the generic one and the
 * block editor's) read the rule itself. Without a team context or a role it hides nothing.
 */
export function useRoleHiddenFields(config: { access?: object } | null | undefined): string[] {
  const team = useOptionalTeamContext()
  const role = team?.userTeams.find(member => member.team.id === team.currentTeam?.id)?.role
  const rules = ((config?.access as { fieldVisibility?: unknown } | undefined)?.fieldVisibility ?? []) as { roles: string[]; hideFields: string[] }[]
  return rules.filter(rule => role && rule.roles.includes(role)).flatMap(rule => rule.hideFields)
}
