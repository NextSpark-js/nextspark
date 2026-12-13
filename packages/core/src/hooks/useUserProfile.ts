'use client'

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useAuth } from './useAuth'
import { withBasePath } from '../lib/base-path'
import { USER_PROFILE_WITH_META_QUERY_KEY } from './useUserSettings'
import { hookError } from './hook-error'

export interface UserProfile {
  id: string
  email: string
  firstName: string | null
  lastName: string | null
  country: string | null
  timezone: string | null
  language: string | null
  image: string | null
  emailVerified: boolean
  createdAt: string
  updatedAt: string
  authMethod: string
  /** The account has a password to sign in with */
  hasPassword: boolean
  /** The account has none and the app serves password sign-in: it can set a first one */
  canSetPassword: boolean
}

export function useUserProfile() {
  const { user: authUser, isLoading: authLoading, signOut } = useAuth()
  
  // Fetch complete user profile data
  const { data: profile, isLoading: profileLoading, error } = useQuery<UserProfile>({
    // The query useEnsureUserMetadata runs on every dashboard load: one request for both (#655)
    queryKey: USER_PROFILE_WITH_META_QUERY_KEY(authUser?.id),
    queryFn: async () => {
      const response = await fetch(withBasePath('/api/user/profile?includeMeta=true'), { credentials: 'include' })
      if (!response.ok) {
        throw hookError('PROFILE_FETCH_FAILED', 'Failed to fetch profile', { status: response.status })
      }
      return response.json()
    },
    enabled: !!authUser,
    staleTime: 1000 * 60 * 5, // Cache for 5 minutes
    gcTime: 1000 * 60 * 60, // Keep in cache for 1 hour
  })

  const queryClient = useQueryClient()
  const isLoading = authLoading || profileLoading

  // Return unified user data - prefer profile data when available, fallback to auth user
  const user = profile || authUser

  const hasPassword = profile?.hasPassword === true
  const canSetPassword = profile?.canSetPassword === true

  // Update profile mutation
  const updateProfileMutation = useMutation({
    mutationFn: async (data: Partial<UserProfile>) => {
      const response = await fetch(withBasePath('/api/user/profile'), {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(data),
      })
      if (!response.ok) {
        throw hookError('PROFILE_UPDATE_FAILED', 'Failed to update profile', { status: response.status })
      }
      return response.json()
    },
    onSuccess: () => {
      // Invalidate and refetch profile data
      queryClient.invalidateQueries({ queryKey: ['user-profile'] })
    },
  })

  const updateProfile = updateProfileMutation.mutateAsync

  return {
    user,
    profile,
    hasPassword,
    canSetPassword,
    isLoading,
    error,
    signOut,
    updateProfile,
    updateProfileMutation,
    // Keep auth loading separate for cases where we only need basic auth check
    isAuthLoading: authLoading,
    isProfileLoading: profileLoading,
  }
}