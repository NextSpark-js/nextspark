/**
 * Teams System Object - TypeScript Types
 *
 * Teams are system objects with dedicated services, not generic entities.
 * This file contains all TypeScript types for the teams system.
 *
 * @module core/lib/teams/types
 */

import { APP_CONFIG_MERGED } from '../config/config-sync'

// =============================================================================
// TEAM ROLE TYPES (Extensible)
// =============================================================================

/**
 * Core team roles that are always available
 * These are the base roles defined in the core config
 */
export type CoreTeamRole = 'owner' | 'admin' | 'member' | 'viewer'

/**
 * Team member role - extensible type
 *
 * Themes declare which team roles exist via app.config.ts teams.roles
 * (REPLACE model); role definitions live in permissions.config.ts.
 * The `& {}` trick allows string literals while maintaining autocomplete
 * for the core roles.
 *
 * @example
 * ```typescript
 * // Core roles work as expected
 * const role: TeamRole = 'owner' // OK
 *
 * // Custom roles defined in theme config also work
 * const customRole: TeamRole = 'editor' // OK if 'editor' is in availableTeamRoles
 * ```
 */
export type TeamRole = CoreTeamRole | (string & {})

/**
 * Validate if a string is a valid team role
 *
 * Checks against the merged config's availableTeamRoles.
 * Use this for runtime validation of role values.
 *
 * @param role - The role string to validate
 * @returns True if the role exists in availableTeamRoles
 *
 * @example
 * ```typescript
 * if (isValidTeamRole(someRole)) {
 *   // someRole is guaranteed to be in config
 * }
 * ```
 */
export function isValidTeamRole(role: string): role is TeamRole {
  const availableRoles = APP_CONFIG_MERGED.teams?.roles?.availableTeamRoles ?? []
  return availableRoles.includes(role)
}

/**
 * Get all available team roles from merged config
 */
export function getAvailableTeamRoles(): readonly string[] {
  // Last-resort fallback only if the merged config is missing; never resurrect non-owner
  // roles ('owner' is the only forced invariant). config-sync always populates this in practice.
  return APP_CONFIG_MERGED.teams?.roles?.availableTeamRoles ?? ['owner']
}

// Invitation status enum
export type InvitationStatus = 'pending' | 'accepted' | 'declined' | 'expired'

// Base Team interface
export interface Team {
  id: string
  name: string
  slug: string
  description: string | null
  ownerId: string
  avatarUrl: string | null
  isGlobal: boolean
  settings: Record<string, any>
  /** Only in a response for a member who can edit the team (`team.edit`); see lib/teams/response.ts (#564) */
  metadata?: Record<string, unknown>
  createdAt: string
  updatedAt: string
  deletedAt?: string | null
}

// Team Member interface
export interface TeamMember {
  id: string
  teamId: string
  userId: string
  role: TeamRole
  invitedBy: string | null
  joinedAt: string
  createdAt: string
  updatedAt: string
}

// Team Invitation interface
export interface TeamInvitation {
  id: string
  teamId: string
  email: string
  role: TeamRole
  status: InvitationStatus
  token: string
  invitedBy: string
  expiresAt: string
  acceptedAt: string | null
  declinedAt: string | null
  createdAt: string
  updatedAt: string
}

// Extended Team with members
export interface TeamWithMembers extends Team {
  members: TeamMember[]
  memberCount: number
}

// Extended Team with subscription (for future Phase 2)
export interface TeamWithSubscription extends Team {
  subscription?: {
    id: string
    planId: string
    status: string
    trialEndsAt?: string
  }
}

// User's membership in a team
export interface UserTeamMembership {
  team: Team
  role: TeamRole
  joinedAt: string
  /** The activeTeamId cookie names this team for the session that asked (GET /api/v1/teams `isActive`). */
  isActive?: boolean
}

// API Request types
export interface CreateTeamRequest {
  name: string
  slug: string
  description?: string
}

export interface UpdateTeamRequest {
  name?: string
  slug?: string
  description?: string
  avatarUrl?: string
  settings?: Record<string, any>
}

export interface InviteMemberRequest {
  email: string
  role: Exclude<TeamRole, 'owner'> // Cannot invite as owner
}

export interface UpdateMemberRoleRequest {
  role: Exclude<TeamRole, 'owner'> // Cannot promote to owner
}

// API Response types
export interface TeamListResponse {
  teams: TeamWithMembers[]
  pagination?: {
    page: number
    limit: number
    total: number
    totalPages: number
  }
}

export interface TeamDetailResponse {
  team: TeamWithMembers
}

export interface MemberListResponse {
  members: (TeamMember & { user?: any })[]
}

export interface InvitationListResponse {
  invitations: (TeamInvitation & { team?: Team })[]
}

// =============================================================================
// ADMIN API TYPES (for superadmin endpoints)
// =============================================================================

/**
 * Team with owner information (admin view)
 * Used in superadmin endpoints and admin hooks
 */
export interface TeamWithOwner {
  id: string
  name: string
  owner: {
    id: string
    name: string
    email: string
  }
  memberCount: number
  /** The team's newest subscription; null when it has none */
  plan?: { name: string | null; slug: string | null; status: string | null } | null
  createdAt: string
  updatedAt: string
}

/**
 * Admin teams list response
 * Response format from /api/superadmin/teams
 */
export interface AdminTeamsResponse {
  teams: TeamWithOwner[]
  counts: {
    total: number
    user: number
    system: number
  }
  pagination: {
    page: number
    limit: number
    total: number
    totalPages: number
    hasMore: boolean
  }
  metadata?: {
    requestedBy: string
    requestedAt: string
    source: string
  }
}

/**
 * Parameters for admin teams query
 */
export interface AdminTeamsParams {
  search?: string
  type?: 'user' | 'system'
  /** The column to sort by; the API defaults to createdAt, newest first */
  sort?: 'name' | 'members' | 'createdAt'
  order?: 'asc' | 'desc'
  page?: number
  limit?: number
}
