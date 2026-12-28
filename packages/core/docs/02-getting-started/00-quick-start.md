# Quick Start

Create a NextSpark project, run it, sign in and change something. About 10 minutes, with a PostgreSQL database at hand. The steps are the same for a person and for a coding agent: every command is written out, and every choice that is not obvious says what to pick.

> **Contributing to NextSpark itself?** Cloning the repository is a different setup: see [CONTRIBUTING.md](https://github.com/NextSpark-js/nextspark/blob/main/CONTRIBUTING.md).

## Requirements

| Needs | Version | Check |
|-------|---------|-------|
| Node.js | 22.14 or later | `node -v` |
| pnpm | 10 (10.34.6 or later), 11 or 12; npm, yarn and bun are not supported | `pnpm -v` |
| PostgreSQL | 15, 16 or 17, reachable over TCP, and an empty database in it | `psql "<url>" -c "select 1"` |
| git | any | `git --version` |

Node.js 22.14+ is the floor. Without pnpm, `corepack enable` provides it. Corepack needs Node.js 22.14.0 or later to download pnpm: Corepack in Node.js 22.13.x fails with `Cannot find matching keyid`. A local database is enough (`createdb my_app`); [Database setup](./03-database-setup.md) has Docker and hosted options.

## 1. Create the project

```bash
pnpm dlx create-nextspark-app@latest my-app
cd my-app
```

It asks three questions (languages, team mode, billing), installs the dependencies, writes `.env` with `BETTER_AUTH_SECRET` already generated, builds the registries and makes the first git commit. To answer them in the command and be asked nothing:

```bash
pnpm dlx create-nextspark-app@latest my-app --yes --teams multi-tenant --locales en,es
```

`--teams` is `multi-tenant`, `single-tenant` or `single-user`; `--help` lists every option, and the [project wizard](./03-project-wizard.md) explains each one.

> **On the day of a release, `@latest` can give the previous version.** pnpm 11 and 12 skip a version published less than a day ago, so `@latest` resolves to the one before it, and an option the new version added (such as `--teams`) fails with `unknown option`. Name the version to get the new one: look it up with `pnpm view create-nextspark-app dist-tags.latest` (or `npm view create-nextspark-app version`), then `pnpm dlx create-nextspark-app@<that version> my-app`. The project it creates pins the `@nextsparkjs/*` packages to the same version.

## 2. Connect the database

In `.env`, replace the placeholder `DATABASE_URL` with the URL of your database:

```bash
DATABASE_URL="postgresql://postgres:password@localhost:5432/my_app"
```

In development the **owner's** URL (the role that created the database) is all you need. The other connection variables in `.env` (`DATABASE_SERVICE_URL`, `MIGRATE_DATABASE_URL`) stay commented out. Check the project at any time with:

```bash
pnpm exec nextspark doctor
```

`doctor` warns `Row-level security is NOT applied` while `DATABASE_URL` is the owner or a superuser. That is expected in development. Connecting as the restricted runtime role `nextspark_app` is a production step, and a new project does not start in production without it: [Runtime role + cutover](../10-backend/03-rls-policies.md#runtime-role--cutover). The second warning, about the client address, is also for deployment.

## 3. Create the tables and the sample users

```bash
pnpm db:migrate     # the tables and the project's entity migrations
pnpm db:seed        # development only: the two development users, and any sample-data file
```

`db:migrate` creates no user. `db:seed` creates the two development users, `superadmin@nextspark.dev` and `developer@nextspark.dev`, and applies the sample-data files of the project, if it has any. Their password is in `devKeyring` of `config/dev.config.ts`; the command never prints it. It applies nothing when `NODE_ENV` is `production`: never seed a database that holds real data.

## 4. Run it and sign in

```bash
pnpm dev
```

Open <http://localhost:3000> (`pnpm dev -p 3001` for another port; then set `NEXT_PUBLIC_APP_URL` in `.env` to match). The first request takes a few seconds while Next.js compiles. `pnpm dev` also generates the registries and `src/app`, and regenerates them when you save a file.

Go to <http://localhost:3000/login>:

- **With a password:** the form asks for an email code by default. Click **Sign in with a password instead**, and use `superadmin@nextspark.dev` and the password of `config/dev.config.ts`. In development the **Dev Keyring** on the page fills them in.
- **With a code:** enter the email, click **Email me a sign-in code**. Without an email provider the email is printed in the terminal where `pnpm dev` runs, and its subject is the code (`550991 is your verification code`). `pnpm exec nextspark auth:otp <email>` prints the current code and nothing else, for scripts and agents.

You land on `/dashboard`. The project is not ready for production sign-in until `RESEND_API_KEY` and `EMAIL_FROM`, or Google credentials, are set: see [production sign-in provider](./03-project-wizard.md#production-sign-in-provider).

## 5. Make your first change

Leave the server running. Open `config/app.config.ts` and change `app.name`:

```typescript
app: {
  name: "Gym Desk",
```

Save it, and the title of the page <http://localhost:3000/login> becomes `Sign in | Gym Desk` after a few seconds, without restarting. Everything you write lives in the project: `entities/`, `config/`, `messages/`, `templates/`, `styles/`, `components/`, `public/`, `blocks/`, `lib/`, `emails/`, `migrations/` and `plugins/` (the list may not be complete: anything that is not generated is yours). `src/app/` and `.nextspark/` are generated and git-ignored: never edit them.

## Next steps

1. **Add your own data:** [Building your first feature](./04-first-project.md) creates an entity (table, translations, permissions, sample data) and gets its screens and API without writing a route.
2. **Check your work in the generated project** as you go: `pnpm exec nextspark doctor`, `pnpm build:registries` after a change to entities or config when `pnpm dev` is not running, `pnpm exec tsc --noEmit`, `pnpm lint` and `pnpm test`.
3. **Change the look:** [First customization](./09-first-customization.md).
4. **Deploy:** [Deployment](./08-deployment.md), after the runtime role of step 2 and a production sign-in provider.

If something fails: [Troubleshooting](./10-troubleshooting.md), and [Environment configuration](./05-environment-configuration.md) for every variable.
