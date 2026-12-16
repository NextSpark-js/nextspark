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

### Create Invitation
`POST /api/v1/team-invitations`

Send a new invitation to join the team.

**Request Body:**
```json
{
  "email": "newuser@example.com",
  "role": "member"
}
```

**Roles:**
- `member` - Basic team member
- `admin` - Can manage team settings and members
- `owner` - Full control (only one per team)

### Cancel Invitation
`DELETE /api/v1/team-invitations/[id]`

Cancel a pending invitation.

**Path Parameters:**
- `id` (string, required): Invitation ID

### Resend Invitation
`POST /api/v1/team-invitations/[id]/resend`

Resend the invitation email.

**Path Parameters:**
- `id` (string, required): Invitation ID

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
