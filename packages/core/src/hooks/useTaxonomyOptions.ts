'use client'

import { useQuery } from '@tanstack/react-query'
import { useOptionalTeamContext } from '../contexts/TeamContext'
import { fetchWithTeam } from '../lib/api/entities'

/**
 * The options of an entity's taxonomy for the block editor's category selector. They are the active team's, so the
 * request waits until the team is chosen (`fetchWithTeam` reads it from the browser at call time) and the team is
 * part of the key (no TeamProvider above: nothing to wait for).
 */
export function useTaxonomyOptions(apiPath: string | undefined, enabled: boolean) {
  const team = useOptionalTeamContext()
  const ready = team?.isReady ?? true
  const query = useQuery({
    queryKey: ['taxonomies', apiPath, team?.currentTeam?.id ?? null],
    queryFn: async () => {
      const response = await fetchWithTeam(`/api/v1/${apiPath}`)
      if (!response.ok) return { data: [] }
      return response.json()
    },
    enabled: enabled && !!apiPath && ready,
  })
  // waiting for the team is still loading, so the selector doesn't show "none" meanwhile
  return { ...query, isLoading: query.isLoading || (enabled && !!apiPath && !ready) }
}
