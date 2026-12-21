---
description: "Reset database and run all migrations"
---

# do:reset-db

**Context:** {{{ input }}}

---

## MANDATORY: Read Skill First

Read `.claude/skills/database-migrations/SKILL.md` for migration patterns.

---

## Reset Commands

### Full Reset (Development Only)

```bash
# Drop and recreate the database (psql or your database console), then:
pnpm db:migrate
```

In the NextSpark monorepo itself, for the database of `apps/dev`:

```bash
pnpm db:reset          # says what it would drop, and changes nothing
pnpm db:reset --yes    # empties the public schema, then migrations and sample data
```

It refuses `NODE_ENV=production`, and a database that is not on this machine unless `--expect-host <host>` names
it. A database on another host may be one other people use: adding `--expect-host` is the user's decision, never
an agent's.

### Migration Only (Safe)

```bash
# Run pending migrations
pnpm db:migrate
```

---

## Warning

**NEVER reset a production database.**

Only use reset in development environments.

---

## After Reset

1. Verify tables exist:
   ```bash
   psql $DATABASE_URL -c "\dt"
   ```

2. Check sample data:
   ```bash
   pnpm db:seed  # If available
   ```

---

## Troubleshooting

| Issue | Solution |
|-------|----------|
| Connection refused | Check DATABASE_URL in .env |
| Permission denied | Check database user permissions |
| Migration failed | Check SQL syntax in migration files |
