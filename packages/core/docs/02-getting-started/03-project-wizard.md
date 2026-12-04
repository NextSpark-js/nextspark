# NextSpark Project Wizard

> **Experimental:** The blog, crm and productivity templates (starter is stable) — not part of the stable 1.0 surface and may change without a deprecation period.

The NextSpark CLI wizard helps you create a new project with a customized starter theme. It provides an interactive experience to configure your project's settings.

## Running the Wizard

```bash
pnpm exec nextspark init
```

Or with options:

```bash
# Quick mode (fewer questions)
pnpm exec nextspark init --quick

# Expert mode (all options)
pnpm exec nextspark init --expert

# Use a preset
pnpm exec nextspark init --preset saas
pnpm exec nextspark init --preset blog
pnpm exec nextspark init --preset crm

# Choose the languages without prompts (with --yes or a preset)
pnpm exec nextspark init --yes --locales en,es
```

## Wizard Steps (10 Steps)

### Step 1: Project Type
- **Web only**: Standard flat Next.js project
- **Web + Mobile**: pnpm monorepo with a Next.js web app and an Expo mobile app sharing the same backend

### Step 2: Project Info
- **Project Name**: Display name for your project
- **Project Slug**: URL-friendly identifier (e.g., `my-app`)
- **Project Description**: Brief description of your project

### Step 3: Team Configuration
- **Team Mode**: `multi-tenant` | `single-tenant` | `single-user`
- **Team Roles**: Select roles (owner, admin, member, viewer, or custom)

### Step 4: Internationalization
- **Default Locale**: Primary language (en, es, fr, de, it, pt)
- **Supported Locales**: Additional languages

A non-interactive run (`--yes` or a preset) takes the languages from `--locales en,es` (and `--default-locale es`), with the same result as choosing them here: the default is `en` when selected, else the first, and the list is read in the catalog's order, once each. An unknown locale, an empty list or a default outside the list is an error that lists the valid values. In a fully interactive run `--locales` is ignored with a warning. With `create-nextspark-app` the flags are checked before the install.

### Step 5: Billing Configuration
- **Billing Model**: `free` (default) | `freemium` | `paid`. `freemium` and `paid` are experimental and print a notice; `free` has no billing, no notice and no plan limits.
- **Currency**: USD, EUR, GBP, CAD, AUD

### Step 6: Features
- Analytics Dashboard
- Team Management
- Billing & Subscriptions (experimental, off by default)
- API Access
- Documentation Site

### Step 7: Content Features
- **Pages with Page Builder**: the `pages` entity (its API, migrations and permissions) and the page builder blocks
- **Blog**: the `posts` entity (its API, migrations and permissions) and the Post Content block

A project has the entities you choose here and no others: the starter template bundles both (both are chosen by default), and the wizard removes the one you do not choose, with its permissions. With neither, the project has the `tasks` entity only and no blocks.

### Step 8: Authentication
- Email code (passwordless): the default
- Email & Password: sign-up, sign-in, password reset
- Google OAuth

The methods you pick are the `auth.methods` of `config/app.config.ts`, in this order. The default (an email code, with or without Google) leaves `methods` out, as core's default is the same; any other answer writes it. Email verification is always required for password sign-in, so it is not a question.

### Step 9: Dashboard Features
- Global Search
- Notifications
- Theme Toggle
- Support/Help Menu
- Quick Create
- Superadmin Access
- DevTools Access

### Step 10: Dev Tools
- Dev Keyring (development credentials)
- Debug Mode

## Production Sign-In Provider

Login is passwordless by default (an emailed one-time code, plus Google
OAuth) — neither path works in production without a provider, and a
password is never used as an automatic fallback. After Theme & Plugin
Selection, a genuinely interactive run (not `--yes`, not `--quick`, not a
`--preset` run) asks how to handle it:

- **Resend** — a masked prompt for `RESEND_API_KEY` and the sender address
  (`EMAIL_FROM`). Values are validated against the same shape core's
  auth readiness check expects (e.g. `re_...` keys, no `@resend.dev` /
  `@yourdomain.com` sender).
- **Google OAuth** — a masked prompt for `GOOGLE_CLIENT_ID` and
  `GOOGLE_CLIENT_SECRET`. Only offered when Step 8 (Authentication) enabled Google OAuth.
- **Both**, or **configure later** — postpones setup. The project still
  generates, but is marked **LOCAL-ONLY / not production-ready for
  sign-in** in `.env` and in the wizard's final summary, with instructions
  to either set the variables above or declare runtime-only injection
  (`NEXTSPARK_AUTH_RUNTIME_ONLY=email,google`) before `nextspark prepare
  --production` / `nextspark build`.

Anything entered here is written only to the project's local `.env` — never
to `.env.example`, never to the console, and never to the wizard summary.
`--yes`, `--quick`, and `--preset` runs always postpone this step rather
than prompting, so a non-interactive run never blocks on it.

## Presets

Presets pre-configure all settings for common use cases:

| Preset | Team Mode | Billing | Content Features |
|--------|-----------|---------|------------------|
| **saas** (`--yes` default) | multi-tenant | free | pages: true, blog: true |
| **blog** | single-user | free | pages: false, blog: true |
| **crm** | single-tenant | paid | pages: true, blog: false |

A preset is configuration only: `--preset crm` sets a single-tenant, paid configuration on the starter template, and the wizard says so. The CRM and blog templates are `--theme crm` and `--theme blog` (experimental), which combine with the preset (`--preset crm --theme crm`).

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

### Demo Theme Installation
Before starting the wizard, you can optionally install a demo theme to explore NextSpark features:

```
Would you like to install the demo theme first? (recommended for exploration)
```

### Interactive Preview
After configuration, the wizard shows a preview of files to be created before generation.

### Environment Setup
The wizard can automatically:
- Copy `.env.example` to `.env`
- Write `nextspark.config.ts` with template provenance and enabled local plugins
- Generate secure `BETTER_AUTH_SECRET`
- Configure database URL

### Git Integration
Optionally initialize a Git repository with an initial commit.

### Doctor Command
`nextspark doctor` checks dependencies, configuration, `DATABASE_URL` and imports. On a newly generated project all four checks pass; `tsconfig.json` is read as JSONC, so the comments the generated file carries are valid.

## What's New

### Recent Improvements

1. **Content Features Step (Step 7)**
   - Optional Pages with Page Builder support
   - Optional Blog with Posts entity
   - The starter's bundled pages and posts are removed when not chosen

2. **Dashboard Features**
   - All 7 topbar features now configurable
   - Support, Quick Create, Superadmin Access, DevTools Access

3. **DX Improvements**
   - Demo theme installation
   - Interactive config preview
   - Environment auto-setup
   - Git initialization
   - Doctor diagnostics

4. **Empty Directory Support**
   - Wizard can now run from an empty directory
   - Automatically creates `package.json` if missing

## Pending Improvements

### Custom Dashboard Components
Future wizard step to create custom sidebar and topbar components:
- User can choose to add custom dashboard components to their theme
- Creates a `/components` folder with custom Sidebar and Topbar
- Edits the dashboard layout to use custom components
- Components initially identical to core, but fully customizable
