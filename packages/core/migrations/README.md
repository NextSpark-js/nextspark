# Core migrations

SQL migrations for the tables NextSpark itself needs: Better Auth, users and metadata, API keys, teams, billing, media, scheduled actions, taxonomies and the row-level security roles and policies.

- Files are applied in filename order and tracked by filename, so an applied file is never edited: a change is a new file.
- Numbering is not contiguous (there is no `020`), and `090` and `091` hold sample data.
- Run them with `pnpm db:migrate` in a generated project (`nextspark db:migrate`); `pnpm db:seed` loads the sample data. Do not run the files by hand with `psql`.
- A project's own migrations live in the project, not here. See `docs/10-backend/02-migrations.md` in this package for how both are ordered.
