'use client'

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { withBasePath } from '../lib/base-path'
import { hookError } from './hook-error'
import { readServerMessage } from './hook-error-message'

/**
 * Hook to manage team invitations
 */
export function useTeamInvitations() {
  const queryClient = useQueryClient()

  const { data: invitations = [], isLoading } = useQuery({
    queryKey: ['team-invitations'],
    queryFn: async () => {
      const response = await fetch(withBasePath('/api/v1/team-invitations'))
      if (!response.ok) throw hookError('TEAM_INVITATIONS_FETCH_FAILED', 'Failed to fetch invitations', { status: response.status })
      const data = await response.json()
      return data.invitations || []
    },
    staleTime: 2 * 60 * 1000 // 2 minutes
  })

  const acceptInvitationMutation = useMutation({
    mutationFn: async (token: string) => {
      const response = await fetch(withBasePath(`/api/v1/team-invitations/${token}/accept`), {
        method: 'POST'
      })

      if (!response.ok) {
        throw hookError('TEAM_INVITATION_ACCEPT_FAILED', 'Failed to accept invitation', { status: response.status, serverMessage: await readServerMessage(response) })
      }

      return response.json()
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['team-invitations'] })
      queryClient.invalidateQueries({ queryKey: ['teams'] })
    }
  })

  const declineInvitationMutation = useMutation({
    mutationFn: async (token: string) => {
      const response = await fetch(withBasePath(`/api/v1/team-invitations/${token}/decline`), {
        method: 'POST'
      })

      if (!response.ok) {
        throw hookError('TEAM_INVITATION_DECLINE_FAILED', 'Failed to decline invitation', { status: response.status, serverMessage: await readServerMessage(response) })
      }

      return response.json()
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['team-invitations'] })
    }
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
