# NextSpark Project Wizard

> **Experimental:** The blog, crm and productivity templates (starter is stable), the first-party plugins, billing and the web-and-mobile project type — not part of the stable 1.0 surface and may change without a deprecation period.

The NextSpark CLI wizard creates a new project from the starter template. It asks three questions and takes the rest from fixed defaults.

## Running the Wizard

```bash
pnpm dlx create-nextspark-app@latest my-app      # creates the directory, installs, runs the wizard
pnpm exec nextspark init              # the wizard alone, in a directory that already has the packages
```

The project's name is the directory's (`my-app`), its slug is derived from it, and its description is `<name> - built with NextSpark`.

## The three questions

| Question | Choices (default first) | Flag | What it changes |
|----------|-------------------------|------|-----------------|
| **Languages** | English pre-checked; Spanish, French, German, Italian and Portuguese. The default language is asked only when you pick more than one. | `--locales en,es` (and `--default-locale es`) | `i18n.supportedLocales` and `defaultLocale` in `config/app.config.ts`; the other languages' messages are not generated |
| **Team mode** | `multi-tenant`, `single-tenant`, `single-user`; the default (the prompt's preselected choice, and what `--yes` takes) is the template's own: `blog` single-user, `crm` single-tenant, the starter and `productivity` multi-tenant | `--teams <mode>` | `teams.mode` in `config/app.config.ts`, for every template. The roles follow the mode: owner, admin, member and viewer, or only the owner for `single-user` |
| **Billing** | `free`, `freemium` (experimental), `paid` (experimental) | `--billing <model>` | The plans in `config/billing.config.ts`. `free` leaves the billing routes and the Stripe variables out; `freemium` and `paid` turn them on, so the two cannot contradict each other. The currency is USD; change it in `billing.config.ts` |

A flag answers its question and the wizard does not ask it. `--yes` (`-y`) answers every question that has no flag with its default (English, the template's team mode, free) and skips the confirmation, so a run with flags and `--yes` never prompts. An unknown value is an error that lists the valid ones; with `create-nextspark-app` the flags are checked before anything is installed.

```bash
# Nothing is asked: a single-user project in English and Spanish, free
pnpm dlx create-nextspark-app@latest my-app -y --teams single-user --locales en,es

# Asks the languages and the team mode, not billing
pnpm dlx create-nextspark-app@latest my-app --billing free
```

The locales are read in the catalog's order, once each; the default language is `en` when selected, else the first, unless `--default-locale` names another one of the list. `--preset` no longer exists: `--teams` and `--billing` replace it.

## Everything else

These are not asked. They are flags, or fixed to the values the starter has always had.

| Setting | How |
|---------|-----|
| Project type | `--type web` (default) or `--type web-mobile` (a pnpm monorepo with a Next.js web app and an Expo mobile app sharing the same backend; experimental) |
| Name, slug, description | `--name`, `--slug`, `--description`; the directory's name when absent |
| Template | `--theme starter` (default, stable). `blog`, `crm` and `productivity` are experimental and only available through `--theme` |
| Plugins | `--plugins ai,langchain,social-media-publisher` (experimental), not offered in the prompts |
| Content | Pages with the page builder and the blog (posts), as the starter ships them |
| Sign-in | An email code and Google (passwordless), open registration. Change `auth` in `config/app.config.ts` |
| Dashboard | Search, theme toggle, support menu, quick create, superadmin and devtools access; the sidebar starts expanded |
| Dev tools | The dev keyring (development credentials; it only works in development) |

## Production Sign-In Provider

Login is passwordless by default (an emailed one-time code, plus Google
OAuth). Neither path works in production without a provider, and a
password is never used as an automatic fallback. The wizard does not ask for
credentials: every project is generated **LOCAL-ONLY / not production-ready
for sign-in**, marked so in `.env` and in the wizard's final next steps. To
make it ready, set in `.env`:

- **Resend**: `RESEND_API_KEY` and the sender address `EMAIL_FROM` (keys of the
  form `re_...`; not an `@resend.dev` or `@yourdomain.com` sender). It delivers
  the sign-in code. Without it the emails are printed in the dev server log.
- **Google OAuth** (optional): `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

Or declare that your host injects them at runtime
(`NEXTSPARK_AUTH_RUNTIME_ONLY=email,google`) before `nextspark prepare
--production` / `nextspark build`. `pnpm dev` needs none of this.

## Generated Structure

The wizard generates:

```
your-project/
├── src/app/                      # Generated Next.js adapter
├── .nextspark/
│   └── registries/               # Generated registries
├── blocks/                       # Page-builder blocks
├── config/                       # Application configuration
├── entities/                     # Entity definitions
├── messages/                     # i18n translations
├── migrations/                   # Database migrations
├── plugins/                      # Enabled local plugins
├── styles/                       # Project styles
├── templates/                    # Page and layout source
├── tests/                        # Cypress and Jest tests
├── public/                       # Static assets
├── .env                          # Generated local environment
├── .env.example                  # Environment template
├── next.config.mjs
├── nextspark.config.ts
├── tsconfig.json
├── pnpm-workspace.yaml
└── package.json                  # Dependencies & scripts
```

The wizard creates `nextspark.config.ts` at the project root, extracts the selected template into root-level source directories, and keeps application configuration under `config/`.

## DX Features

### Interactive Preview
After the answers, the wizard shows a summary and a preview of the files to be created, and asks for confirmation (`--yes` skips it).

### Environment Setup
The wizard can automatically:
- Copy `.env.example` to `.env`
- Write `nextspark.config.ts` with template provenance and enabled local plugins
- Generate secure `BETTER_AUTH_SECRET`

The `DATABASE_URL` in `.env` is a placeholder: set it yourself ([Quick Start](./00-quick-start.md#2-connect-the-database)).

### Git Integration
`create-nextspark-app` tries to run `git init` and make a first commit, unless you pass `--no-git`. It is best-effort: it is skipped when git is not installed or the project directory is already inside another git repository, and it initializes the repository without committing when the project has no `.gitignore` or the commit fails. `nextspark init` alone does not touch git.

### Doctor Command
`nextspark doctor` checks dependencies, configuration, `DATABASE_URL` and imports. On a newly generated project all four checks pass; `tsconfig.json` is read as JSONC, so the comments the generated file carries are valid.
