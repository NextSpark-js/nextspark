# Admin-Only Endpoints

## Overview

Some endpoints are designed exclusively for superadmins (the product owners) and developers: a developer has every capability of a superadmin, plus the devtools ones. These endpoints give access to global system data, not limited by team isolation.

## Administrative Endpoints

### 1. Users Management

| Endpoint | Method | Description | Authentication |
|----------|--------|-------------|---------------|
| `/api/v1/users` | GET | Lists all the users of the system | `role: superadmin` or `developer` |
| `/api/v1/users` | POST | Creates a new user | `role: superadmin` or `developer` |

**Permission check:**
```typescript
import { hasAdminPermission } from '@nextsparkjs/core/lib/api/auth/permissions'

// In the endpoint:
if (!hasAdminPermission(authResult, 'users:read')) {
  return createApiError('Insufficient permissions. Superadmin access required.', 403)
}
```

### 2. Teams Management

El endpoint `/api/v1/teams` **is NOT admin-only**. It lists the authenticated user's teams.

**Current behavior:**
- GET `/api/v1/teams` → Lists the teams the user is a member of
- Filters by `team_members.userId = authenticated_user_id`
- Accessible by any authenticated user

**To list ALL the teams of the system (future):**
- Create a specific endpoint: `/api/v1/admin/teams`
- Or add a query param: `/api/v1/teams?scope=all` (requires `role: superadmin`)

### 3. API Keys Management

El endpoint `/api/v1/api-keys` **is NOT admin-only**. Each user manages their own keys.

**Current behavior:**
- GET `/api/v1/api-keys` → Lists the authenticated user's API keys
- Filters by `api_key.userId = authenticated_user_id`
- Accessible by any authenticated user

## Implementation

### Helper Function

```typescript
import { authenticateRequest, createAuthFailureResponse } from '@nextsparkjs/core/lib/api/auth/dual-auth'
import { hasAdminPermission } from '@nextsparkjs/core/lib/api/auth/permissions'

// In the endpoint:
export async function GET(request: NextRequest) {
  // The declared scope is 'admin:users'; a key without that scope is rejected
  // inside authenticateRequest (it fails closed)
  const authResult = await authenticateRequest(request, { requiredScope: 'admin:users' })

  if (!authResult.success) {
    return createAuthFailureResponse(authResult)
  }

  // Additional role check (superadmin or developer), independent of the declared scope
  if (!hasAdminPermission(authResult, 'users:read')) {
    return createApiError('Insufficient permissions. Superadmin access required.', 403)
  }

  // ... the endpoint implementation
}
```

### Difference from Team-Scoped Endpoints

| Type | Example | Who can access |
|------|---------|---------------------|
| Admin-Only | `/api/v1/users` | Superadmin or developer |
| Team-Scoped | `/api/v1/teams/[id]/members` | Members of the team |
| User-Scoped | `/api/v1/api-keys` | The user themselves |

## Error Codes

| Code | Message | When |
|--------|---------|--------|
| 401 | Authentication required | No session/API key |
| 403 | Superadmin access required | The user is neither superadmin nor developer |

## Security Best Practices

1. **Always use hasAdminPermission()** - Do not reimplement the logic
2. **Validate both session and API key** - The helper handles both cases
3. **Clear error messages** - "Superadmin access required" (do not reveal details)
4. **Log failed attempts** - For security auditing

## Testing

### Unit Tests

```typescript
import { isSuperAdmin, hasAdminPermission } from '@nextsparkjs/core/lib/api/auth/permissions'

describe('Admin Authentication', () => {
  it('should allow superadmin session', () => {
    const authResult = {
      success: true,
      type: 'session',
      user: { id: '1', role: 'superadmin', email: 'admin@test.com' }
    }
    expect(hasAdminPermission(authResult)).toBe(true)
  })

  it('should reject normal user', () => {
    const authResult = {
      success: true,
      type: 'session',
      user: { id: '1', role: 'member', email: 'user@test.com' }
    }
    expect(hasAdminPermission(authResult)).toBe(false)
  })
})
```

### Manual Testing

**Scenario 1: A normal user tries to access**
```bash
# Sign in as a user with role: member
curl -X GET http://localhost:3010/api/v1/users \
  -H "Cookie: better-auth.session_token=..." \
  -H "Content-Type: application/json"

# Expected result: 403 Insufficient permissions. Superadmin access required.
```

**Scenario 2: A superadmin accesses**
```bash
# Sign in as a user with role: superadmin
curl -X GET http://localhost:3010/api/v1/users \
  -H "Cookie: better-auth.session_token=..." \
  -H "Content-Type: application/json"

# Expected result: 200 with the list of all the users
```

**Scenario 3: API key of a normal user**
```bash
# API key with the users:read scope of a normal user
curl -X GET http://localhost:3010/api/v1/users \
  -H "Authorization: Bearer sk_test_..." \
  -H "Content-Type: application/json"

# Expected result: 403 Insufficient permissions. Superadmin access required.
```

**Scenario 4: API key of a superadmin**
```bash
# API key with the users:read scope of a superadmin
curl -X GET http://localhost:3010/api/v1/users \
  -H "Authorization: Bearer sk_test_..." \
  -H "Content-Type: application/json"

# Expected result: 200 with the list of users
```

## Migration Notes

**Phase 3 Security Update:**
- Added a superadmin check to `/api/v1/users` (GET and POST)
- Created the centralized `hasAdminPermission()` helper
- Implemented double validation: role + scope (for API keys)
- Security tests added in `packages/core/tests/jest/api/admin-auth.test.ts`

**Before Phase 3:**
- Any session could access `/api/v1/users`
- Only API keys had scope validation

**After Phase 3:**
- Only superadmins and developers can access (session or API key)
- Unified validation with `hasAdminPermission()`
