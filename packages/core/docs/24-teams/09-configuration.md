---
title: Configuration
description: Teams system configuration options
---

# Configuration

The Teams system can be customized through dashboard configuration and entity settings.

## Dashboard Configuration

### User Menu Settings

Control the user role display in the topbar:

```typescript
// core/lib/config/dashboard.config.ts
// or config/dashboard.config.ts

export const DASHBOARD_CONFIG = {
  topbar: {
    userMenu: {
      enabled: true,
      showAvatar: true,
      showEmail: true,
      showRole: false, // Disabled - team roles shown in TeamSwitcher instead
      items: [
        { type: 'link', label: 'navigation.profile', href: '/dashboard/settings/profile', icon: 'user' },
        { type: 'link', label: 'navigation.settings', href: '/dashboard/settings', icon: 'settings' },
        { type: 'divider' },
        { type: 'action', label: 'buttons.signOut', action: 'signOut', icon: 'log-out' },
      ],
    },
  },
  // ...
}
```

### Teams Settings Page

Enable/disable the Teams settings page:

> **Important**: These feature flags control UI visibility but do **not** override mode restrictions. For example, setting `createTeams: true` won't enable team creation in `single-user` mode. The Teams Mode configuration in `app.config.ts` takes precedence.

```typescript
export const DASHBOARD_CONFIG = {
  settings: {
    pages: {
      teams: {
        enabled: true,
        label: 'settings.pages.teams',
        description: 'settings.pages.teamsDescription',
        icon: 'users',
        order: 7,
        features: {
          // Note: These are additional UI controls, not overrides for mode restrictions
          createTeams: true,   // UI flag, mode still controls actual ability
          manageMembers: true,
          inviteMembers: true, // Won't work in single-user mode regardless
          teamSettings: true,
        },
      },
    },
  },
}
```

**Mode vs Feature Flag Priority:**

| Mode | `createTeams: true` Effect |
|------|---------------------------|
| `single-user` | ❌ Still disabled (mode restriction) |
| `single-tenant` | ❌ Still disabled (mode restriction) |
| `multi-tenant` | ✅ Enabled (further controlled by `allowCreateTeams` option) |

## Entity Configuration

### Team Isolation

Enable team isolation for entities:

```typescript
// Entity config
export const entityConfig: EntityConfig = {
  slug: 'my-entity',

  // Enable team isolation
  features: {
    teamIsolation: true,
  },

  // Configure sharing behavior
  access: {
    // true = all team members see all records
    // false = users only see their own records
    shared: true,
  },
}
```

### Access Levels

| Setting | Description | Use Case |
|---------|-------------|----------|
| `shared: true` | All team members see all records | Projects, Documents |
| `shared: false` | Users only see their own records | Tasks, Notes |

## Teams Entity (Core)

The Teams entity is a core entity that cannot be overridden:

```typescript
// core/lib/entities/core/teams/config.ts
export const teamsConfig: EntityConfig = {
  slug: 'teams',
  isCore: true, // Cannot be overridden

  name: {
    singular: 'Team',
    plural: 'Teams',
  },

  showInMenu: false, // Not in entity navigation
  showInQuickCreate: false,

  api: {
    enabled: false, // Custom API routes used instead
  },
}
```

## Internationalization

### Translation Keys

Teams translations are in the entity messages:

```text
core/lib/entities/core/teams/messages/
├── en.json
└── es.json
```

### Key Structure

```json
{
  "entity": {
    "singular": "Team",
    "plural": "Teams"
  },
  "fields": {
    "name": "Team Name",
    "slug": "Slug",
    "description": "Description",
    "role": "Role"
  },
  "roles": {
    "owner": "Owner",
    "admin": "Admin",
    "member": "Member",
    "viewer": "Viewer"
  },
  "actions": {
    "create": "Create Team",
    "invite": "Invite Member",
    "switch": "Switch Team"
  },
  "switcher": {
    "switchTeam": "Switch Team",
    "manageTeams": "Manage Teams",
    "active": "Active",
    "switchingTo": "Switching Team",
    "switchComplete": "Team Switched!",
    "loadingTeamData": "Loading team data...",
    "ready": "Ready! Redirecting..."
  },
  "messages": {
    "created": "Team created successfully",
    "memberInvited": "Member invited successfully"
  },
  "errors": {
    "notFound": "Team not found",
    "slugExists": "This slug is already in use"
  }
}
```

### Adding Custom Translations

If you need additional translation keys:

```typescript
// Use the teams namespace
const t = useTranslations('teams')

// Access translations
t('switcher.switchTeam') // "Switch Team"
t('roles.admin') // "Admin"
```

## Better Auth Integration

### Auto-Create Team on Signup

Teams are created automatically via Better Auth hooks based on the configured mode:

> **Important**: Team creation depends on the `teams.mode` setting in `app.config.ts`. Different modes create teams at different times or require invitations.

```typescript
// core/lib/auth.ts
export const auth = betterAuth({
  // ...
  databaseHooks: {
    user: {
      create: {
        after: async (user) => {
          const teamsMode = TEAMS_CONFIG.mode

          switch (teamsMode) {
            case 'single-user':
            case 'multi-tenant':
              // Always create a team for the user
              await TeamService.create(user.id, `${user.name}'s Team`)
              break

            case 'single-tenant':
              // Only first user creates the global team
              const existingTeam = await TeamService.getGlobal()
              if (!existingTeam) {
                await TeamService.create(user.id, `${user.name}'s Company`)
              }
              // Subsequent users must be invited
              break
          }
        }
      }
    }
  }
})
```

**Team Creation by Mode:**

| Mode | Team Created on Signup |
|------|------------------------|
| `single-user` | Team (auto) - isolated workspace |
| `single-tenant` | Team (first user only, then invite-required) |
| `multi-tenant` | Team (auto) - can create more if `allowCreateTeams: true` |

**Single-Tenant Special Case:**

In `single-tenant` mode, the first user to sign up creates the global team and becomes its owner. Subsequent signups are blocked and must use the invitation flow:

```typescript
// Simplified flow for single-tenant mode
async function handleSignup(userData) {
  if (isPublicSignupRestricted()) {
    // Check if global team exists
    const globalTeam = await TeamService.getGlobal()

    if (!globalTeam) {
      // First user: create global team
      return await TeamService.create(user.id, `${user.name}'s Team`)
    } else {
      // Subsequent users: must use invitation
      throw new Error('PUBLIC_SIGNUP_RESTRICTED')
    }
  }
}
```

### Team Limits

Three options limit teams and their members. The server enforces all three.

```typescript
// app.config.ts
export const themeAppConfig: DeepPartial<AppConfig> = {
  teams: {
    mode: 'multi-tenant',
    options: {
      allowCreateTeams: true,  // false: a user owns at most 1 team (default: true)
      maxTeamsPerUser: 5,      // teams a user can own (default: no limit)
      maxMembersPerTeam: 50,   // seats per team, on top of the plan's limit (default: no limit)
    }
  }
}
```

### allowCreateTeams Option

Applies to `POST /api/v1/teams`, which only exists in `multi-tenant` mode (`403 TEAM_CREATION_DISABLED` in the other modes).

| Setting | Behavior |
|---------|----------|
| `allowCreateTeams: true` (default) | Users can create teams, up to `maxTeamsPerUser` when it is set |
| `allowCreateTeams: false` | A user who already owns a team cannot create another (`403 MAX_TEAMS_REACHED`) |

**Note:** The signup team is always created. These settings only control creation of additional teams, but the signup team counts as a team the user owns.

### maxTeamsPerUser Option

The number of teams a user can own, counting the teams they own that are not deleted (the signup team included). A number `>= 0` sets the limit; `-1`, `null` or no value means no limit. `POST /api/v1/teams` refuses with `403 MAX_TEAMS_REACHED` once the user owns that many, with the limit in `details.limit`. Two creations by the same user are counted one after the other, so they cannot both take the last free place. With `allowCreateTeams: false`, a user still owns one team at most, whatever this value is.

### maxMembersPerTeam Option

The seat limit of a team. The limit that applies is the smaller finite value of the team's plan `team_members` limit (from its `active`, `trialing` or `past_due` subscription) and `maxMembersPerTeam`; `-1`, `null` or no value means unlimited, and with no finite value on either side there is no cap.

- **Pending invitations hold seats.** An invitation that is pending and has not expired reserves a seat until it is accepted, declined, cancelled or expires. Inviting is refused with `403 SEAT_LIMIT_REACHED` when members plus pending invitations already reach the limit.
- **Accepting uses the invitation's seat.** Accepting (`POST /api/v1/team-invitations/:token/accept`) and `signup-with-invite` count the members only. They are refused with `SEAT_LIMIT_REACHED` only when the members alone reach the limit, typically because the limit dropped after the invitations were sent; the invitation then stays `pending`, and accepting it works once a seat is free.
- **Concurrent requests.** Invites, accepts and signups with an invitation for the same team lock the team and are counted one after the other. When two invitees accept the last free seat at once, exactly one joins; the other gets `SEAT_LIMIT_REACHED` and their invitation stays `pending`.
- **Signup with an invitation to a full team** is refused before the account is created, so it creates nothing. The check runs again when the member row is written; if the last seat was taken in between, the account just created is removed again and the invitation stays `pending`, so the person signs up once a seat is free.

The refusal carries `details.limit`, `details.members` and `details.pendingInvitations`. See [API Reference](./03-api-reference.md#invite-member).

### deletedRetentionDays Option

A deleted team is kept for `teams.options.deletedRetentionDays` days (default `30`) before the `teams:purge-deleted` scheduled action removes it. See [Team Deletion](./11-team-deletion.md).

### Session Context

Server code learns the active team from the `activeTeamId` cookie, which `POST /api/v1/teams/switch` sets to `<session id>:<team id>` for a signed-in browser (an API key gets `400 SESSION_REQUIRED` and sends `x-team-id` instead):

- The dashboard layouts read it from the verified session (`getDashboardPermissionContext`), only when this session wrote it, and check permissions in that team, or in the user's default team (the earliest joined) while the session has none. They do not trust the `x-active-team-id` header the proxy forwards.
- API routes use `resolveTeamContext`: the `x-team-id` header, then the cookie of this session, then the default team.
- Server actions use the cookie of this session, and answer "No active team selected" without it.

## Mobile Navigation

### MobileMoreSheet Configuration

The TeamSwitcher is included in mobile navigation:

```typescript
// core/components/dashboard/mobile/MobileMoreSheet.tsx
import { TeamSwitcherCompact } from '@nextsparkjs/core/components/teams/TeamSwitcherCompact'

// Positioned between menu items and sign out
<Separator className="my-2" />
<TeamSwitcherCompact className="border-0 p-0" />
<Separator className="my-4" />
```

## Environment Variables

No specific environment variables are required for Teams, but ensure these are set:

```env
# Database (required for team storage)
DATABASE_URL=postgresql://...

# Email (required for invitations)
RESEND_API_KEY=...
EMAIL_FROM=noreply@yourdomain.com

# App URL (required for invitation links)
NEXT_PUBLIC_APP_URL=https://yourdomain.com
```

## Feature Flags

You can disable teams features globally:

```typescript
// Example feature flag implementation
const TEAMS_FEATURES = {
  enabled: true,
  createWorkTeams: true,
  invitations: true,
  roleManagement: true,
}

// In components
if (!TEAMS_FEATURES.createWorkTeams) {
  return null // Hide create team option
}
```

## Performance Tuning

### Query Optimization

The Teams system uses optimized queries:

```sql
-- Helper function caches team IDs
CREATE FUNCTION get_user_team_ids() RETURNS TEXT[]
STABLE -- Can be cached during transaction
```

### Index Configuration

Ensure these indexes exist for performance:

```sql
-- Teams
CREATE INDEX idx_teams_owner ON teams("ownerId");
CREATE INDEX idx_teams_slug ON teams(slug);

-- Members
CREATE INDEX idx_team_members_user ON team_members("userId");
CREATE INDEX idx_team_members_team ON team_members("teamId");

-- Invitations
CREATE INDEX idx_invitations_token ON team_invitations(token);
CREATE INDEX idx_invitations_email ON team_invitations(email);
```

## Related Documentation

- [Overview](./01-overview.md) - System architecture
- [UI Components](./05-ui-components.md) - Component customization
- [Troubleshooting](./10-troubleshooting.md) - Common issues
