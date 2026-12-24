'use client'

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { withBasePath } from '../lib/base-path'
import { hookError } from './hook-error'
import { requestError } from './hook-error-message'

/**
 * Hook to manage the signed-in user's own team invitations: `invitations` lists the pending ones sent to their verified
 * email (GET /api/v1/team-invitations), each with `teamName`, `teamSlug`, `inviterName`, `inviterEmail` and the `token` that
 * `acceptInvitation` and `declineInvitation` take.
 */
export function useTeamInvitations() {
  const queryClient = useQueryClient()

  const { data: invitations = [], isLoading } = useQuery({
    queryKey: ['team-invitations'],
    queryFn: async () => {
      const response = await fetch(withBasePath('/api/v1/team-invitations'))
      if (!response.ok) throw hookError('TEAM_INVITATIONS_FETCH_FAILED', 'Failed to fetch invitations', { status: response.status })
      // createApiResponse puts the list in `data`: { success, data: [...], info: { page, limit, total, ... } }
      const body = await response.json()
      return Array.isArray(body.data) ? body.data : []
    },
    staleTime: 2 * 60 * 1000 // 2 minutes
  })

  // the list is fetched again after every answer (a row answered elsewhere leaves it) and awaited, so focus moves once the row is gone;
  // only a request that got no answer (`cause`) does not wait: with the server down the fetch retries for seconds before the person reads the error
  const settled = (_data: unknown, error: Error | null) => {
    const fetched = queryClient.invalidateQueries({ queryKey: ['team-invitations'] })
    if (!(error && 'cause' in error && error.cause)) return fetched
  }

  const acceptInvitationMutation = useMutation({
    mutationFn: async (token: string) => {
      // a request that fails: the same coded error as a refused answer, so the catalog's text shows, not the browser's English
      const response = await fetch(withBasePath(`/api/v1/team-invitations/${token}/accept`), {
        method: 'POST'
      }).catch(cause => {
        throw hookError('TEAM_INVITATION_ACCEPT_FAILED', 'Failed to accept invitation', { cause })
      })

      if (!response.ok) {
        throw await requestError('TEAM_INVITATION_ACCEPT_FAILED', 'Failed to accept invitation', response)
      }

      return response.json()
    },
    // the promise is returned so that mutateAsync resolves once the teams are fetched again (TEAMS_QUERY_KEY of TeamContext)
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['user-teams'] }),
    onSettled: settled
  })

  const declineInvitationMutation = useMutation({
    mutationFn: async (token: string) => {
      // a request that fails: the same coded error as a refused answer, so the catalog's text shows, not the browser's English
      const response = await fetch(withBasePath(`/api/v1/team-invitations/${token}/decline`), {
        method: 'POST'
      }).catch(cause => {
        throw hookError('TEAM_INVITATION_DECLINE_FAILED', 'Failed to decline invitation', { cause })
      })

      if (!response.ok) {
        throw await requestError('TEAM_INVITATION_DECLINE_FAILED', 'Failed to decline invitation', response)
      }

      return response.json()
    },
    onSettled: settled
  })

  return {
    invitations,
    isLoading,
    acceptInvitation: acceptInvitationMutation.mutate,
    acceptInvitationAsync: acceptInvitationMutation.mutateAsync,
    isAccepting: acceptInvitationMutation.isPending,
    declineInvitation: declineInvitationMutation.mutate,
    declineInvitationAsync: declineInvitationMutation.mutateAsync,
    isDeclining: declineInvitationMutation.isPending
  }
}
