# Team Invitations API

Manage team invitations for adding new members to teams.

## Overview

The Team Invitations API allows you to create, list, and manage pending invitations to join a team. Invitations are sent via email and can be accepted by the recipient.

## Authentication

All endpoints require authentication via:
- **Session cookie** (for browser-based requests)
- **API Key** header (for server-to-server requests)

## Endpoints

### List Invitations
`GET /api/v1/team-invitations`

Returns the invitations sent to the authenticated user's email when it is verified (an account that has not verified it gets an empty list), `pending` unless `status` says otherwise, newest first, with `page` and `limit`. Each one carries the team (`teamName`, `teamSlug`) and the inviter (`inviterName`, `inviterEmail`). `token` is included for a signed-in session and left out for an API key.

**Example Response:**
```json
{
  "success": true,
  "data": [
    {
      "id": "inv_123",
      "teamId": "team_abc123",
      "email": "newuser@example.com",
      "role": "member",
      "status": "pending",
      "expiresAt": "2024-02-15T10:30:00Z",
      "createdAt": "2024-01-15T10:30:00Z",
      "teamName": "Great Team",
      "teamSlug": "great-team",
      "inviterName": "John Doe",
      "inviterEmail": "john@example.com"
    }
  ],
  "info": { "page": 1, "limit": 20, "total": 1 }
}
```

### Create, list and cancel a team's invitations
These are routes of the team, which need `team.members.invite`:

- `POST /api/v1/teams/:teamId/members` with `{ "email": "newuser@example.com", "role": "member" }` sends an invitation. The address is stored in lower case, without surrounding spaces, and an invitation or a membership of the same address in another case is found (`INVITATION_EXISTS`, `ALREADY_MEMBER`).
- `GET /api/v1/teams/:teamId/invitations?status=pending` lists the invitations of the team (`status` is `pending`, `accepted`, `declined` or `expired`; another value is `400 VALIDATION_ERROR`).
- `DELETE /api/v1/teams/:teamId/invitations?id=:invitationId` cancels a pending one.

### Accept or decline
`POST /api/v1/team-invitations/:token/accept` and `POST /api/v1/team-invitations/:token/decline`, as the invited user. `GET /api/v1/team-invitations/:token` shows the team, the inviter, the role and the expiry to whoever holds the link.

## Invitation Flow

1. Admin creates invitation with email and role
2. System sends invitation email with unique link
3. Recipient clicks link and signs up/signs in
4. User is automatically added to the team

## Error Responses

| Status | Description |
|--------|-------------|
| 400 | Bad Request - Invalid parameters |
| 401 | Unauthorized - Missing or invalid auth |
| 403 | Forbidden - Insufficient permissions |
| 404 | Not Found - Invitation doesn't exist |
| 409 | Conflict - User already in team or invitation pending |
| 422 | Validation Error - Invalid email |
