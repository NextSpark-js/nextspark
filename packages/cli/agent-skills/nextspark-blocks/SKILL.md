---
name: nextspark-blocks
description: "Creates and changes page-builder blocks in blocks/ (schema, fields, component, scope, thumbnail, texts) and explains patterns and public rendering. Use when the user asks for a new section, block, hero, pricing table, FAQ or landing page piece, a new field on a block, a reusable group of blocks, or why a block does not show in the editor."
license: MIT
metadata:
  source: "@nextsparkjs/cli"
---

# NextSpark blocks

A block is a page section an editor adds and configures in the dashboard. Pages and posts store a list of block instances (`id`, `blockSlug`, `props`). Each block is a folder in `blocks/`. The starter ships `hero`, `cta-section`, `features-grid`, `testimonials` and `text-content`.

## Before creating one

1. Read the existing blocks. If one already draws the layout, set its fields in the editor: no code.
2. If it needs one more option (alignment, columns, a second button), add a field to it.
3. Create a new block only for a different content structure or layout.
4. If the same blocks with the same content repeat across pages, use a pattern, not a block.

## Rules

- A block has these files: `config.ts`, `schema.ts`, `fields.ts`, `component.tsx` and `index.ts`. `thumbnail.png` and `examples.ts` (sample props) are optional. A folder missing one of the first four is skipped with a warning.
- The folder name equals `config.slug`.
- `scope` is required. A block without it is available nowhere. Use entity slugs (`'pages'`, `'posts'`) or `'*'`.
- The registry reads `config.ts` as text: `slug`, `name`, `description`, `category`, `icon`, `scope` and `allowInPatterns` must be literals, never variables or function calls.
- `schema.ts` exports `export const schema = ...`, extending `baseBlockSchema`.
- `component.tsx` exports one value: the component, as a named export and as default. No `async`, no server-only imports and no database reads, because the editor also renders it in the browser.
- Saved props are not parsed with the schema when a page renders, so schema defaults do not apply there. Default every optional prop in the component's signature and tolerate missing arrays. A field added later is absent from pages already saved.
- Block texts visitors read come from props, so editors write them per page. Do not hardcode them.
- Never edit `.nextspark/` or `src/app/`.

## The base fields

`baseBlockSchema` and `baseContentFields`, `baseDesignFields`, `baseAdvancedFields` (all from `@nextsparkjs/core/types/blocks`) already give:

- content tab: `title`, `content` (rich text), `cta` (`text`, `link`, `target`)
- design tab: `backgroundColor`
- advanced tab: `className`, `id`

Do not redefine them. `name` in a field definition must match the schema key; `tab` is `content`, `design` or `advanced`. Field types include `text`, `textarea`, `rich-text`, `url`, `number`, `select`, `radio`, `checkbox`, `image`, `color`, `date`, `relationship` (with `targetEntity`) and `array` (with `itemFields`).

Categories: `hero`, `content`, `features`, `cta`, `testimonials`, `media`, `forms`, `navigation`, `footer`, `pricing`, `team`, `stats`, `faq`, `newsletter`, `other`.

## Minimum example

New folder `blocks/faq/`.

```ts
// config.ts
import type { BlockConfig } from '@nextsparkjs/core/types/blocks'

export const config: Omit<BlockConfig, 'schema' | 'fieldDefinitions' | 'Component' | 'examples'> = {
  slug: 'faq',
  name: { en: 'FAQ', es: 'Preguntas frecuentes' },
  description: { en: 'Questions and answers', es: 'Preguntas y respuestas' },
  category: 'faq',
  icon: 'HelpCircle',
  scope: ['pages'],
}
```

```ts
// schema.ts
import * as z from 'zod'
import { baseBlockSchema } from '@nextsparkjs/core/types/blocks'

export const schema = baseBlockSchema.extend({
  items: z.array(z.object({ question: z.string().min(1), answer: z.string().min(1) })).min(1),
})

export type FaqBlockProps = z.infer<typeof schema>
```

```ts
// fields.ts
import { baseDesignFields, baseAdvancedFields, type FieldDefinition } from '@nextsparkjs/core/types/blocks'

export const fieldDefinitions: FieldDefinition[] = [
  { name: 'title', label: 'Title', type: 'text', tab: 'content' },
  {
    name: 'items',
    label: 'Questions',
    type: 'array',
    tab: 'content',
    itemFields: [
      { name: 'question', label: 'Question', type: 'text', tab: 'content', required: true },
      { name: 'answer', label: 'Answer', type: 'textarea', tab: 'content', required: true },
    ],
  },
  ...baseDesignFields,
  ...baseAdvancedFields,
]

export const fields = fieldDefinitions
```

`baseContentFields` adds `title`, `content` and `cta` at once: use it only when the component draws the three.

```tsx
// component.tsx
import { buildSectionClasses } from '@nextsparkjs/core/types/blocks'
import type { FaqBlockProps } from './schema'

export function FaqBlock({ title, items = [], backgroundColor, className, id }: FaqBlockProps) {
  return (
    <section id={id} className={buildSectionClasses('py-16 px-4 @md:py-24', { backgroundColor, className })} data-cy="block-faq">
      <div className="container mx-auto max-w-3xl">
        {title && <h2 className="mb-8 text-3xl font-bold @md:text-4xl">{title}</h2>}
        {items.map((item, index) => (
          <details key={index} className="border-b py-4">
            <summary className="cursor-pointer font-medium">{item.question}</summary>
            <p className="pt-2 text-muted-foreground">{item.answer}</p>
          </details>
        ))}
      </div>
    </section>
  )
}

export default FaqBlock
```

```ts
// index.ts
export { config } from './config'
export { schema } from './schema'
export { fields } from './fields'
export { FaqBlock as Component } from './component'
export type { FaqBlockProps } from './schema'
```

## Component details

- Each block sits in a container, so size with container variants (`@sm:`, `@md:`, `@lg:`), not `sm:`/`md:`. Check it at 375 px.
- Use theme classes (`bg-card`, `text-muted-foreground`, `bg-primary`), not fixed colors.
- `image` values are a URL or `{ mediaId, url }`: declare them with `mediaRefSchema` and read them with `resolveMediaUrl` (both in `@nextsparkjs/core/types/blocks`).
- Render `rich-text` only through `sanitizeBlockHtml` from `@nextsparkjs/core/lib/blocks/sanitize-html`.
- Wrap internal links and image URLs in `withBasePathIfInApp` from `@nextsparkjs/core/lib/base-path`.

## Texts and thumbnail

`name` and `description` take a string or one text per locale; put every locale the project has. Field `label` and `helpText` are plain strings. `thumbnail.png` must be a real PNG; without it the block has no preview in the picker.

## Patterns

A pattern is a team-owned group of blocks made in the dashboard at `/dashboard/patterns`, not in code. A page stores a reference to it, so editing the pattern changes every page that uses it. Only published patterns are offered and rendered. Set `allowInPatterns: false` in `config.ts` to keep a block out of them.

## Public rendering

Builder entities with `access.public: true` and `access.basePath` get a generated route that renders published items with their blocks on the server (`pages` at `/<slug>`, `posts` at `/blog/<slug>`). Item pages are cached and refreshed when the item is saved. To lay out an item page yourself, add a new file `templates/(public)/<basePath>/[...slug]/page.tsx`.

## Check

1. `pnpm build:registries` (`pnpm dev` also regenerates on change). Read the warnings about the block.
2. In the dashboard, edit a page, add the block, fill each tab, preview, publish and open the public URL.
3. `GET /api/v1/blocks` lists the block; `POST /api/v1/blocks/validate` with `{ "blockSlug": "<slug>", "props": {} }` checks props against its schema.

Missing from the picker: check `scope` against the entity, the four required files, and that the registry was rebuilt.

Reference: https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/18-page-builder/04-creating-blocks.md
