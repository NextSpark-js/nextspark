# Project Migrations

This folder holds the database migrations of this project. The core migrations (users, teams, billing, and the sample
data) are applied from `@nextsparkjs/core`; add yours here.

## Running Migrations

```bash
pnpm db:migrate
# Local development only: also load the sample users and data
pnpm db:seed
```

## Creating New Migrations

1. Create a new SQL file with the next number prefix
2. Follow the naming convention: `NNN_description.sql`
3. Include proper comments explaining the migration
