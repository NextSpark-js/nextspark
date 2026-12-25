# Teams API

Manage teams, members, subscriptions, and multi-tenancy features.

## Overview

The Teams API provides comprehensive team management including CRUD operations, member management, invitations, subscriptions, and usage tracking. Teams are the organizational unit for multi-tenancy, and resources are scoped to teams via Row Level Security (RLS).

## Authentication

All endpoints require authentication via:
- **Session cookie** (for browser-based requests)
- **API Key** header (for server-to-server requests)

## Team Endpoints

### List Teams
`GET /api/v1/teams`

Returns teams the current user belongs to. With a session, `isActive` is true on the team the session chose (the `activeTeamId` cookie `POST /api/v1/teams/switch` writes); with an API key it is always false.

**Query Parameters:**
- `limit` (number, optional): Maximum records to return. Default: 20
- `offset` (number, optional): Number of records to skip. Default: 0

**Example Response:**
```json
{
  "success": true,
  "data": [
    {
      "id": "team_abc123",
      "name": "Acme Corp",
      "slug": "acme-corp",
      "avatarUrl": "/uploads/team-logo.png",
      "createdAt": "2024-01-15T10:30:00Z",
      "isActive": true
    }
  ],
  "pagination": {
    "total": 3,
    "limit": 20,
    "offset": 0
  }
}
```

### Create Team
`POST /api/v1/teams`

Create a new team. The creating user becomes the team owner.

**Request Body:**
```json
{
  "name": "New Team",
  "slug": "new-team"
}
```

Only in `multi-tenant` mode (`403 TEAM_CREATION_DISABLED` otherwise). `teams.options.allowCreateTeams: false` lets a user own one team at most, and `teams.options.maxTeamsPerUser` (a number `>= 0`; `-1` or `null` means no limit) caps the teams a user owns that are not deleted; either refusal is `403 MAX_TEAMS_REACHED` (with `maxTeamsPerUser`, the limit is in `details.limit`).

**Errors:** `400 VALIDATION_ERROR`, `403 TEAM_CREATION_DISABLED`, `403 MAX_TEAMS_REACHED`, `409 SLUG_EXISTS`.

### Get Team Details
`GET /api/v1/teams/[teamId]`

Returns detailed information about a specific team including member count.

**Response:**
```json
{
  "success": true,
  "data": {
    "id": "team_abc123",
    "name": "Acme Corp",
    "slug": "acme-corp",
    "description": "Our main team",
    "avatarUrl": "/uploads/logo.png",
    "memberCount": 5,
    "userRole": "owner",
    "createdAt": "2024-01-15T10:30:00Z"
  }
}
```

### Update Team
`PATCH /api/v1/teams/[teamId]`

Update team settings. Requires `teams.update` permission (owner/admin).

**Request Body (partial update):**
```json
{
  "name": "Updated Team Name",
  "description": "New description",
  "avatarUrl": "/uploads/new-logo.png"
}
```

### Delete Team
`DELETE /api/v1/teams/[teamId]`

Delete a team. Only its owner can. A team with a paid subscription, the global team and the system admin team cannot be deleted.

**Errors:** `403 INSUFFICIENT_PERMISSIONS` (not the owner), `403 GLOBAL_TEAM_DELETE_FORBIDDEN`, `403 SYSTEM_TEAM_DELETE_FORBIDDEN`, `404 TEAM_NOT_FOUND`, `409 TEAM_HAS_PAID_SUBSCRIPTION` (a paid subscription that is `active`, `trialing` or `past_due`: cancel it first), `409 TEAM_DELETE_VETOED` (a `team.before_delete` hook refused).

---

## Member Endpoints

### List Team Members
`GET /api/v1/teams/[teamId]/members`

Returns all members of a team with pagination.

**Query Parameters:**
- `page` (number, optional): Page number. Default: 1
- `limit` (number, optional): Items per page. Default: 20
- `role` (string, optional): Filter by role (owner, admin, member, viewer)
- `search` (string, optional): Search by name or email

**Example Response:**
```json
{
  "success": true,
  "data": [
    {
      "id": "member_123",
      "userId": "user_456",
      "teamId": "team_abc",
      "role": "admin",
      "userName": "John Doe",
      "userEmail": "john@example.com",
      "userImage": "/avatars/john.png",
      "joinedAt": "2024-01-20T14:00:00Z"
    }
  ],
  "pagination": {
    "page": 1,
    "limit": 20,
    "total": 5,
    "totalPages": 1
  }
}
```

### Invite Member
`POST /api/v1/teams/[teamId]/members`

Create an invitation for a new team member. Requires `members.invite` permission.

**Request Body:**
```json
{
  "email": "newuser@example.com",
  "role": "member"
}
```

**Role Hierarchy:** Users can only invite to roles below their own level, the same rule as changing a role (an admin invites members and viewers, not admins).

**Seats:** a pending invitation that has not expired holds a seat. Inviting is refused with `403 SEAT_LIMIT_REACHED` when members plus pending invitations already reach the team's limit: the smaller finite value of the plan's `team_members` limit and `teams.options.maxMembersPerTeam` (`-1`, `null` or no value means unlimited). `details` carries `limit`, `members` and `pendingInvitations`.

**Errors:** `400 VALIDATION_ERROR`, `403 FORBIDDEN`, `403 ROLE_HIERARCHY_VIOLATION`, `403 INVITATIONS_DISABLED` (`single-user` mode), `403 SEAT_LIMIT_REACHED`, `404 TEAM_NOT_FOUND`, `409 ALREADY_MEMBER`, `409 INVITATION_EXISTS`, `429 RATE_LIMIT_EXCEEDED`.

### Update Member Role
`PATCH /api/v1/teams/[teamId]/members/[memberId]`

Update a team member's role. Requires admin+ permissions.

**Request Body:**
```json
{
  "role": "admin"
}
```

### Remove Member
`DELETE /api/v1/teams/[teamId]/members/[memberId]`

Remove a member from the team. Cannot remove the last owner.

### Leave Team
`DELETE /api/v1/teams/[teamId]/members/me`

The signed-in user leaves the team (their own membership, never one named in the request). The owner cannot leave without transferring ownership first, and nobody leaves the system admin team (its membership follows the user's role). Only in `multi-tenant` mode.

**Errors:** `403 OWNER_CANNOT_LEAVE`, `403 SYSTEM_TEAM_LEAVE_DISABLED`, `403 TEAM_LEAVE_DISABLED` (not `multi-tenant` mode), `404 MEMBER_NOT_FOUND`.

### Transfer Ownership
`POST /api/v1/teams/[teamId]/transfer-ownership`

Hand the team to a current member: they become `owner` and the caller becomes `admin`, in one transaction. Only the team's owner can call it, with a session (API keys are not accepted).

**Request Body:**
```json
{
  "newOwnerId": "user-id-of-a-member"
}
```

**Errors:** `400 SAME_OWNER`, `403 NOT_OWNER` (the caller does not own the team), `404 NOT_A_MEMBER` (the user is not a member of the team), `401` without a session.

---

## Invitation Endpoints

### List Team Invitations
`GET /api/v1/teams/[teamId]/invitations`

Returns pending invitations for a team.

**Query Parameters:**
- `status` (string, optional): Filter by status (pending, accepted, expired)

### Create Invitation
Invitations are created with `POST /api/v1/teams/[teamId]/members` (see Invite Member); this route has no `POST`.

### Cancel Invitation
`DELETE /api/v1/teams/[teamId]/invitations?id=[invitationId]`

Cancels a pending invitation, which frees the seat it held. Requires `team.members.invite`.

Accepting (`POST /api/v1/team-invitations/[token]/accept`) and `POST /api/v1/auth/signup-with-invite` also answer `403 SEAT_LIMIT_REACHED` when the team is full (they count members only, since the invitation already holds its seat; the invitation stays pending) and `403 INVITATIONS_DISABLED` in `single-user` mode.

---

## Subscription Endpoints

### Get Team Subscription
`GET /api/v1/teams/[teamId]/subscription`

Returns the team's active subscription details, or `null` when the team has not subscribed yet. Requires `billing.view` permission.

**Response:**
```json
{
  "success": true,
  "data": {
    "subscription": null
  }
}
```

When an active subscription exists, `subscription` contains its details.

---

## Usage & Quota Endpoints

### Check Usage Limit
`GET /api/v1/teams/[teamId]/usage/[limitSlug]`

Check current usage against plan limits.

**Path Parameters:**
- `limitSlug`: The limit identifier (e.g., "team_members", "storage_gb", "api_calls")

**Response:**
```json
{
  "success": true,
  "data": {
    "limit": "team_members",
    "current": 4,
    "max": 10,
    "remaining": 6,
    "percentage": 40
  }
}
```

---

## Invoice Endpoints

### List Team Invoices
`GET /api/v1/teams/[teamId]/invoices`

Returns billing invoices for the team.

**Query Parameters:**
- `limit` (number): Number of invoices to return
- `status` (string): Filter by status (paid, open, void)

### Get Invoice
`GET /api/v1/teams/[teamId]/invoices/[invoiceNumber]`

Returns a specific invoice with download URL.

---

## Utility Endpoints

### Switch Active Team
`POST /api/v1/teams/switch`

Switch the user's active team context. Sets a cookie for server-side access.

**Request Body:**
```json
{
  "teamId": "team_abc123"
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "success": true,
    "teamId": "team_abc123",
    "message": "Active team switched successfully"
  }
}
```

---

## Team Roles

| Role | Permissions |
|------|------------|
| **owner** | Full access, billing, delete team, transfer ownership |
| **admin** | Manage members, update team settings, view billing |
| **member** | Access team resources, standard operations |
| **viewer** | Read-only access to team resources |

## Error Responses

| Status | Code | Description |
|--------|------|-------------|
| 400 | VALIDATION_ERROR | Invalid parameters or request body |
| 401 | AUTHENTICATION_FAILED | Missing or invalid authentication |
| 403 | INSUFFICIENT_PERMISSIONS | User lacks required permissions |
| 403 | ROLE_HIERARCHY_VIOLATION | Cannot invite to higher role |
| 403 | TEAM_CREATION_DISABLED | Team creation is only available in `multi-tenant` mode |
| 403 | MAX_TEAMS_REACHED | The user already owns `maxTeamsPerUser` teams, or already owns one with `allowCreateTeams: false` |
| 403 | INVITATIONS_DISABLED | Invitations are not used in `single-user` mode |
| 403 | SEAT_LIMIT_REACHED | The team has no free seat (members plus pending invitations when inviting; members when accepting) |
| 403 | NOT_TEAM_MEMBER | User is not a member of the team |
| 403 | GLOBAL_TEAM_DELETE_FORBIDDEN | The global team cannot be deleted |
| 403 | SYSTEM_TEAM_DELETE_FORBIDDEN | The system admin team cannot be deleted |
| 409 | TEAM_HAS_PAID_SUBSCRIPTION | The team has a paid subscription that has not ended |
| 409 | TEAM_DELETE_VETOED | A `team.before_delete` hook refused |
| 404 | TEAM_NOT_FOUND | Team not found or no access |
| 409 | ALREADY_MEMBER | User is already a team member |
| 409 | INVITATION_EXISTS | Pending invitation already exists |
| 409 | SLUG_EXISTS | Team slug already taken |
| 409 | TEAM_HAS_PAID_SUBSCRIPTION | The team has a paid subscription that is `active`, `trialing` or `past_due`; cancel it before deleting the team |
| 409 | TEAM_DELETE_VETOED | A `team.before_delete` hook refused the deletion |

## Related APIs

- **[Users](/api/v1/users)** - User profiles and team membership
- **[Team Invitations](/api/v1/team-invitations)** - Manage pending invitations
- **[Billing](/api/v1/billing)** - Subscription management and checkout
- **[API Keys](/api/v1/api-keys)** - Team-scoped API keys
- **[Dynamic Entities](/api/v1/{entity})** - Team-scoped entity data
