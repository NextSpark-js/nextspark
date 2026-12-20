# My Sessions API

The devices signed in to the caller's account: list them, sign one out, or sign out every other one. The Security page of the dashboard uses these endpoints.

## Authentication

**Session cookie only.** An API key is refused with `403` (`SESSION_REQUIRED`): signing a device out is an account action, not something a key does.

A session's `token` is the value of its cookie, so it is never in a response. A session is named by its `id`, which can not be used to act as it. Better Auth's own `GET /api/auth/list-sessions` is not served (`404`): this endpoint replaces it.

## Endpoints

### List sessions
`GET /api/v1/users/me/sessions`

The caller's sessions that have not expired, newest first, at most 50.

```json
{
  "success": true,
  "data": {
    "sessions": [
      { "id": "x7Zk...", "browser": "Chrome", "os": "macOS", "ipAddress": "203.0.113.5", "createdAt": "2026-12-01T10:15:00.000Z", "current": true }
    ],
    "cookieCacheMinutes": 5
  }
}
```

`browser` and `os` come from the User-Agent when it names a known one, else `null`. `createdAt` is when that device signed in. `current` is the session of this request.

### Sign out one session
`DELETE /api/v1/users/me/sessions/:id`

Signs out the session `id`. `404` (`SESSION_NOT_FOUND`) when it is not the caller's or does not exist; `400` (`CURRENT_SESSION`) for the session of the request, which is signed out with the sign-out button.

```json
{ "success": true, "data": { "revoked": true, "id": "x7Zk...", "cookieCacheMinutes": 5 } }
```

### Sign out every other session
`DELETE /api/v1/users/me/sessions`

Signs out every session of the caller except the one of this request.

```json
{ "success": true, "data": { "revoked": 2, "cookieCacheMinutes": 5 } }
```

## A signed-out device can keep working for a few minutes

Better Auth keeps a signed copy of the session in a cookie (`auth.session.cookieCache` in `app.config.ts`, 5 minutes by default) and believes it until it expires. A device that was signed out stays signed in for up to `cookieCacheMinutes`; `0` means the cache is off and the sign-out is immediate.

## Error Responses

| Status | Code | Description |
|--------|------|-------------|
| 400 | `CURRENT_SESSION` | The id is the session of this request |
| 401 | | No session |
| 403 | `SESSION_REQUIRED` | An API key, or a request that acts as another user |
| 404 | `SESSION_NOT_FOUND` | Not a session of the caller |
| 429 | `RATE_LIMIT_EXCEEDED` | Too many requests (`read` tier for the list, `write` for the sign-outs) |
