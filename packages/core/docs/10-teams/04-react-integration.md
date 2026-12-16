---
title: React Integration
description: TeamContext, hooks, and client-side team management
---

# React Integration

The Teams system provides a React context and custom hooks for managing teams on the client side.

## TeamContext

The `TeamContext` provides global team state and switching functionality.

### Setup

`TeamProvider` and `SubscriptionProvider` are mounted by `DashboardProviders` in the layouts of the areas that work with a team: `dashboard/`, `superadmin/` and `devtools/`. The root layout provides `QueryProvider` and `Toaster` to every route (unless `providers.scope` is `'groups'`, see [Bundle Optimization](../13-performance/02-bundle-optimization.md#app-wide-providers-and-the-react-query-devtools)) but no team providers, so public pages never fetch a signed-in visitor's teams or re-sync the `activeTeamId` cookie.

A route group of your own that uses team hooks mounts them the same way:

```tsx
// app/my-area/layout.tsx
import { DashboardProviders } from '@nextsparkjs/core/providers/DashboardProviders'

export default function MyAreaLayout({ children }: { children: React.ReactNode }) {
  return <DashboardProviders>{children}</DashboardProviders>
}
```

Under the root layout's `QueryProvider`, `DashboardProviders` adds only the team and subscription providers, so the app keeps a single query cache and a single `Toaster`.

### Context Value

```typescript
interface TeamContextValue {
  // Current active team
  currentTeam: Team | null

  // All teams the user belongs to
  userTeams: UserTeamMembership[]

  // Loading state
  isLoading: boolean

  // The teams are loaded AND currentTeam is chosen (isLoading ends one render
  // earlier). A user with no team is ready too. Wait for it before a request or a
  // permission check that needs a team.
  isReady: boolean

  // Switching state (during team change)
  isSwitching: boolean

  // Switch to a different team
  switchTeam: (teamId: string) => Promise<void>

  // Refresh teams list from API
  refreshTeams: () => Promise<void>
}
```

### Using the Context

> **Mode Awareness**: When using the context directly, always check mode capabilities with `useTeamsConfig()` before rendering team switching UI.

```tsx
'use client'

import { useTeamContext } from '@nextsparkjs/core/contexts/TeamContext'
import { useTeamsConfig } from '@nextsparkjs/core/hooks/useTeamsConfig'

function MyComponent() {
  const {
    currentTeam,
    userTeams,
    isLoading,
    isReady,
    isSwitching,
    switchTeam,
    refreshTeams
  } = useTeamContext()

  // Always check mode capabilities
  const { canSwitch, canCreate, canInvite } = useTeamsConfig()

  if (!isReady) {
    return <div>Loading teams...</div>
  }

  return (
    <div>
      <h1>Current Team: {currentTeam?.name}</h1>

      {/* Only show team list if switching is available */}
      {canSwitch && userTeams.length > 1 && (
        <>
          <h2>Your Teams:</h2>
          <ul>
            {userTeams.map(({ team, role }) => (
              <li key={team.id}>
                {team.name} ({role})
                <button
                  onClick={() => switchTeam(team.id)}
                  disabled={isSwitching || team.id === currentTeam?.id}
                >
                  {team.id === currentTeam?.id ? 'Active' : 'Switch'}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {/* Single team display for restricted modes */}
      {!canSwitch && currentTeam && (
        <p>You are working in: {currentTeam.name}</p>
      )}
    </div>
  )
}
```

**Mode Capability Helpers:**

| Helper | Description | Available in Modes |
|--------|-------------|-------------------|
| `canSwitch` | User can switch between teams | `multi-tenant` |
| `canCreate` | User can create new teams | `multi-tenant` |
| `canInvite` | User can invite members | `single-tenant`, `multi-tenant` |
| `allowCreateTeams` | User can create additional teams | `multi-tenant` (controlled by config) |

### Team Switching Behavior

When `switchTeam()` is called:

1. Sets `isSwitching` to `true`
2. Opens the `TeamSwitchModal` with animation
3. Updates `currentTeam` immediately (optimistic)
4. Persists to `localStorage` for hydration
5. Calls `/api/v1/teams/switch` to update server session
6. Clears TanStack Query cache (`queryClient.clear()`)
7. Performs a full page reload to ensure fresh data
8. Dispatches `team-switched` custom event

```tsx
// Listen for team switch events
useEffect(() => {
  const handleTeamSwitch = (event: CustomEvent) => {
    console.log('Team switched to:', event.detail.teamId)
  }

  window.addEventListener('team-switched', handleTeamSwitch)
  return () => window.removeEventListener('team-switched', handleTeamSwitch)
}, [])
```

---

## Custom Hooks

### useTeams

Fetches all teams for the current user using TanStack Query.

```tsx
import { useTeams } from '@nextsparkjs/core/hooks/useTeams'

function TeamList() {
  const { data: teams, isLoading, error, refetch } = useTeams()

  if (isLoading) return <Spinner />
  if (error) return <Error message={error.message} />

  return (
    <ul>
      {teams.map(team => (
        <li key={team.id}>{team.name}</li>
      ))}
    </ul>
  )
}
```

**Options:**

```typescript
const { data } = useTeams({
  search: 'project',   // Search term
  enabled: true,       // Enable/disable query
})
```

### useTeam

Fetches a single team by ID.

```tsx
import { useTeam } from '@nextsparkjs/core/hooks/useTeam'

function TeamDetail({ teamId }: { teamId: string }) {
  const { data: team, isLoading } = useTeam(teamId)

  if (isLoading) return <Spinner />

  return (
    <div>
      <h1>{team.name}</h1>
      <p>{team.description}</p>
      <span>Members: {team.memberCount}</span>
    </div>
  )
}
```

### useTeamMembers

Fetches and manages team members.

```tsx
import { useTeamMembers } from '@nextsparkjs/core/hooks/useTeamMembers'

function MembersList({ teamId }: { teamId: string }) {
  const {
    data: members,
    isLoading,
    updateRole,
    removeMember,
    isUpdating,
    isRemoving
  } = useTeamMembers(teamId)

  const handleRoleChange = async (memberId: string, newRole: string) => {
    await updateRole({ memberId, role: newRole })
  }

  const handleRemove = async (memberId: string) => {
    if (confirm('Remove this member?')) {
      await removeMember(memberId)
    }
  }

  return (
    <table>
      <thead>
        <tr>
          <th>Name</th>
          <th>Email</th>
          <th>Role</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        {members?.map(member => (
          <tr key={member.id}>
            <td>{member.user.firstName} {member.user.lastName}</td>
            <td>{member.user.email}</td>
            <td>
              <select
                value={member.role}
                onChange={e => handleRoleChange(member.id, e.target.value)}
                disabled={isUpdating || member.role === 'owner'}
              >
                <option value="admin">Admin</option>
                <option value="member">Member</option>
                <option value="viewer">Viewer</option>
              </select>
            </td>
            <td>
              {member.role !== 'owner' && (
                <button
                  onClick={() => handleRemove(member.id)}
                  disabled={isRemoving}
                >
                  Remove
                </button>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
```

### useTeamInvitations

The signed-in user's own invitations: the ones sent to their email, to accept or decline. (The invitations of a team, to list and cancel them, are `GET` and `DELETE /api/v1/teams/:teamId/invitations`; sending one is `inviteMember` of [`useTeamMembers`](#useteammembers).)

```tsx
import { useTeamInvitations } from '@nextsparkjs/core/hooks/useTeamInvitations'

function MyInvitations() {
  const {
    // Pending invitations sent to the user, each with teamName, teamSlug, inviterName, inviterEmail and token
    invitations,
    isLoading,

    // Mutations take the invitation's token
    acceptInvitation,
    acceptInvitationAsync,
    declineInvitation,
    declineInvitationAsync,

    // Loading states
    isAccepting,
    isDeclining
  } = useTeamInvitations()

  return (
    <ul>
      {invitations.map(inv => (
        <li key={inv.id}>
          {inv.teamName} - {inv.role} (from {inv.inviterName || inv.inviterEmail})
          <button onClick={() => acceptInvitation(inv.token)} disabled={isAccepting}>Accept</button>
          <button onClick={() => declineInvitation(inv.token)} disabled={isDeclining}>Decline</button>
        </li>
      ))}
    </ul>
  )
}
```

---

## Query Keys

The hooks use consistent query keys for cache management:

```typescript
// Teams list
['teams', { type, search }]

// Single team
['team', teamId]

// Team members
['team-members', teamId]

// A team's invitations (members page)
['team-invitations', teamId]

// The signed-in user's own invitations (useTeamInvitations)
['team-invitations']
```

### Manual Cache Invalidation

```tsx
import { useQueryClient } from '@tanstack/react-query'

function MyComponent() {
  const queryClient = useQueryClient()

  const refreshAllTeamData = () => {
    // Invalidate all team-related queries
    queryClient.invalidateQueries({ queryKey: ['teams'] })
    queryClient.invalidateQueries({ queryKey: ['team-members'] })
    queryClient.invalidateQueries({ queryKey: ['team-invitations'] })
  }

  const refreshSpecificTeam = (teamId: string) => {
    queryClient.invalidateQueries({ queryKey: ['team', teamId] })
    queryClient.invalidateQueries({ queryKey: ['team-members', teamId] })
  }
}
```

---

## TypeScript Types

```typescript
// Team entity
interface Team {
  id: string
  name: string
  slug: string
  description: string | null
  ownerId: string
  avatarUrl: string | null
  settings: Record<string, unknown>
  createdAt: string
  updatedAt: string
}

// Team with member count
interface TeamWithMemberCount extends Team {
  memberCount: number
  userRole?: TeamRole
}

// User's team membership
interface UserTeamMembership {
  team: Team
  role: TeamRole
  joinedAt: string
}

// Team member with user details
interface TeamMember {
  id: string
  teamId: string
  userId: string
  role: TeamRole
  joinedAt: string
  user: {
    id: string
    email: string
    firstName: string | null
    lastName: string | null
    image: string | null
  }
}

// Team invitation
interface TeamInvitation {
  id: string
  teamId: string
  email: string
  role: TeamRole
  status: 'pending' | 'accepted' | 'declined' | 'expired'
  token: string
  expiresAt: string
  invitedBy: string
  team?: Team
  invitedByUser?: {
    firstName: string
    lastName: string
  }
}

// Team roles
type TeamRole = 'owner' | 'admin' | 'member' | 'viewer'
```

---

## Best Practices

### 1. Always Check Loading States

```tsx
const { currentTeam, isLoading } = useTeamContext()

if (isLoading) {
  return <TeamSkeleton />
}

if (!currentTeam) {
  return <NoTeamSelected />
}

return <TeamDashboard team={currentTeam} />
```

### 2. Check Mode Before Rendering Team Features

> **Important**: Always use `useTeamsConfig()` to check mode capabilities before rendering team-related UI. This prevents showing disabled features in restricted modes.

```tsx
import { useTeamsConfig } from '@nextsparkjs/core/hooks/useTeamsConfig'

function TeamFeatures() {
  const { mode, canSwitch, canCreate, canInvite } = useTeamsConfig()

  return (
    <div>
      {/* Team switcher only in multi-tenant mode */}
      {canSwitch && <TeamSwitcher />}

      {/* Create team button only if allowed */}
      {canCreate && <CreateTeamButton />}

      {/* Invite button only if allowed (all modes except single-user) */}
      {canInvite && <InviteMemberButton />}

      {/* Show mode-specific message */}
      {mode === 'single-user' && (
        <p className="text-muted-foreground">
          This is your personal workspace.
        </p>
      )}
    </div>
  )
}
```

**Mode-Specific Considerations:**

| Mode | UI Behavior |
|------|-------------|
| `single-user` | Hide all team collaboration UI |
| `single-tenant` | Show invite UI, hide switcher/create |
| `multi-tenant` | Show all team features |

### 3. Handle Team Context in Server Components

Pass team data from server to client:

```tsx
// Server Component
async function TeamPage({ params }: { params: Promise<{ teamId: string }> }) {
  const { teamId } = await params
  const team = await getTeam(teamId)
  return <TeamClient team={team} />
}

// Client Component
'use client'
function TeamClient({ team }) {
  // Use passed team data, context for switching
  const { switchTeam } = useTeamContext()
  // ...
}
```

### 3. Use Optimistic Updates

The hooks support optimistic updates for better UX:

```tsx
const { updateRole } = useTeamMembers(teamId)

// This will update UI immediately, then sync with server
await updateRole({ memberId, role: 'admin' })
```

### 4. Clean Up on Team Switch

If your component caches team-specific data:

```tsx
useEffect(() => {
  const handleSwitch = () => {
    // Clear local state when team changes
    setLocalData(null)
  }

  window.addEventListener('team-switched', handleSwitch)
  return () => window.removeEventListener('team-switched', handleSwitch)
}, [])
```

## Related Documentation

- [UI Components](./05-ui-components.md) - TeamSwitcher, dialogs, etc.
- [Permissions System](./06-permissions.md) - Role-based access
- [API Reference](./03-api-reference.md) - Backend endpoints
- [Billing Integration](../19-billing/03-hooks-context.md) - Subscription hooks
