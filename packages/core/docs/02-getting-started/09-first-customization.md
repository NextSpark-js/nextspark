# First Customization

Five changes to a project created with `create-nextspark-app` (the `starter` template): its name, its colors, the home page, the sidebar menu and the languages. Each step says what to edit and what you should see. With `pnpm dev` running, saving a file updates the page in a few seconds, except where a step says to restart.

Every path is relative to the project root. Everything you edit lives in the project (`config/`, `styles/`, `messages/`, `entities/`, `templates/`); `src/app/` and `.nextspark/` are generated, never edit them. Start from the [Quick Start](./00-quick-start.md) if the project does not run yet.

## 1. The name

In `config/app.config.ts`:

```typescript
app: {
  name: "Gym Desk",
  description: "Members, plans and visits in one place",
```

**You should see:** the title of <http://localhost:3000/login> becomes `Sign in | Gym Desk`, and the home page says `Welcome to Gym Desk`.

## 2. The colors

`styles/globals.css` holds every color as a CSS variable in [OKLCH](https://oklch.com) (`oklch(lightness chroma hue)`). `:root` is the light theme and `.dark` the dark one, and each has its own values. The main brand color is `--primary` (buttons, links, active items), with `--ring` for focus outlines. Make it violet:

```css
:root {
  --primary: oklch(0.55 0.22 285);
  --ring: oklch(0.55 0.22 285);
}

.dark {
  --primary: oklch(0.72 0.17 285);
}
```

Change the existing lines; do not add a second `:root`. In the dark theme the starter inverts `--primary` (it is nearly white), so give it its own, lighter value.

**You should see:** after signing in, a primary button such as **Create** on `/dashboard/tasks/create` turns violet. Switch the dashboard to the dark theme with its theme toggle: the button takes the lighter violet. The public pages (`/`, `/login`) follow the device's light or dark scheme by default (`defaultMode` of the theme config can fix one); the toggle changes only `/dashboard`, `/devtools` and `/superadmin`.

## 3. The home page

The texts of `/` are in `messages/<locale>/home.json`, one file per language (`en`, `es`). Change `hero.title` and `hero.subtitle` in both:

```json
{ "hero": { "title": "Run your gym with Gym Desk", "subtitle": "Members, plans and visits in one place", "cta": "Get Started" } }
```

(keep the other keys of the file). The layout is `templates/(public)/page.tsx`: edit it to change the sections, and a file there replaces core's version of that route.

**You should see:** the new title and subtitle on <http://localhost:3000>.

## 4. The sidebar menu

The sidebar lists every entity whose config has `ui.dashboard.showInMenu: true`, in `entities/<slug>/<slug>.config.ts`. Set it to `false` in `entities/posts/posts.config.ts`:

```typescript
ui: {
  dashboard: { showInMenu: false, showInTopbar: true },
```

Only the menu changes: the entity is not removed.

**You should see:** the sidebar of `/dashboard` goes from Dashboard, Media, Pages, Posts, Tasks to the same list without Posts. (Home and Settings are in the page's mobile navigation, not in the sidebar.)

## 5. The languages

`i18n.supportedLocales` and `i18n.defaultLocale` in `config/app.config.ts` list the languages of the project (chosen when it was created: `--locales en,es`). The **default language** is the one of the public pages. Set `defaultLocale: 'es'` and **restart `pnpm dev`**: <http://localhost:3000> now answers in Spanish, with `<html lang="es">` and the texts of `messages/es/home.json`. Each signed-in user picks the language of the dashboard in the profile settings.

To add a language, add its code to `supportedLocales` and create `messages/<code>/` with the same files as `messages/en/`, and the same for each entity's `messages/` folder.

## Check your work in the generated project

```bash
pnpm build:registries   # regenerates the registries after a change to entities or config
pnpm exec tsc --noEmit
pnpm lint
pnpm test
```

## Next steps

- [Building your first feature](./04-first-project.md): your own entity, with its table, translations and permissions.
- [Environment configuration](./05-environment-configuration.md) and [Deployment](./08-deployment.md).
- [Troubleshooting](./10-troubleshooting.md).
