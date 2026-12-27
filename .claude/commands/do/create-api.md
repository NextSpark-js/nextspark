---
description: "Create a new API endpoint"
---

# do:create-api

**Endpoint Description:** {{{ input }}}

---

## MANDATORY: Read Skills First

Read these skills completely before proceeding:

1. `.claude/skills/nextjs-api-development/SKILL.md` - API patterns
2. `.claude/skills/entity-api/SKILL.md` - Entity-specific endpoints (if applicable)

---

## Available Scripts

```bash
ls .claude/skills/nextjs-api-development/scripts/
```

Common scripts:
- `scaffold-endpoint.py` - Generate endpoint files
- `generate-crud-tests.py` - Generate Cypress tests
- `validate-api.py` - Validate API structure

---

## Key Patterns

From the skill, remember:

1. **Wrapper:** Use `withApiLogging`
2. **CORS:** Always use `addCorsHeaders(response)`
3. **Auth:** Use `authenticateRequest(req, { requiredScope: '<entity>:<action>' })` for dual auth — undeclared routes reject API keys with 403 `SCOPE_NOT_DECLARED` (#93); use `createAuthFailureResponse(authResult)` on failure
4. **Response:** Use `createApiResponse()` and `createApiError()`
5. **Validation:** Use Zod schemas

---

## Endpoint Location

- Custom endpoints: `<apiDir>/{endpoint}/route.ts` (served at `/api/{endpoint}`; `apiDir` in `nextspark.config.ts`: `routes/` in a new project, `api/` when it is not set)
- Core endpoints (`/api/v1/**`): read-only in `@nextsparkjs/core/routes/api/v1/`; a deliberate override goes in `templates/api/v1/{endpoint}/route.ts`

---

## After Creation

1. Add API scopes to `core/lib/api/keys.ts`
2. Generate tests:
   ```bash
   python .claude/skills/nextjs-api-development/scripts/generate-crud-tests.py --entity {entity}
   ```

---

## Verification

Use the checklist from `nextjs-api-development/SKILL.md` to verify compliance.
