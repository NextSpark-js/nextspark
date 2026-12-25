'use client'

import { useTeamContext } from '../../contexts/TeamContext'

/**
 * For after the user left or deleted a team: leaving the current one moves them to their earliest-joined other team
 * (the TeamContext default), or to the no-team state when there is none.
 */
export function useTeamGone() {
  const { currentTeam, userTeams, switchTeam, refreshTeams } = useTeamContext()

  return async (teamId: string) => {
    if (currentTeam?.id === teamId) {
      const next = userTeams
        .filter(m => m.team.id !== teamId)
        .sort((a, b) => new Date(a.joinedAt).getTime() - new Date(b.joinedAt).getTime())[0]
      if (next) {
        // the switch flow: the cookie, a cleared cache and a reload in the new team
        await switchTeam(next.team.id)
        return
      }
      // no team left: TeamContext clears the current team once the refreshed list is empty
      if (typeof window !== 'undefined') localStorage.removeItem('activeTeamId')
    }
    await refreshTeams()
  }
}
