# Builder Entity API

This document describes the REST API endpoints for managing builder-enabled entities (Pages, Posts, etc.).

## Overview

Builder entities use the **generic entity API** (`generic-handler.ts`) for all CRUD operations. This ensures consistency across all entities and automatic handling of the `blocks` field.

**Endpoints**:
- `/api/v1/pages` - Pages entity
- `/api/v1/posts` - Posts entity
- `/api/v1/{entity}` - Any builder-enabled entity

## Authentication

All API endpoints require a valid session. Include the session cookie in requests:

```typescript
// Using fetch
const response = await fetch('/api/v1/pages', {
  credentials: 'include',  // Include session cookie
  headers: {
    'Content-Type': 'application/json',
  },
})
```

## Builder Request Header

When saving blocks, the builder UI sends a special header to identify the request:

```typescript
// Sent by builder-editor-view.tsx
headers: {
  'Content-Type': 'application/json',
  'x-builder-source': 'true',  // Identifies builder requests
}
```

The generic handler uses this header to determine when to process blocks:

1. **With header** (`x-builder-source: true`): Blocks are saved to database
2. **Without header**: Blocks field is ignored (for security)

This 3-condition validation ensures blocks are only saved through the builder:
- Entity has `builder.enabled: true`
- Request has `x-builder-source` header
- Request payload contains `blocks`

## Endpoints

### List Pages

**GET** `/api/v1/pages`

Returns a paginated list of pages.

**Query Parameters**:

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `status` | string | - | Filter by status (`draft`, `published`, `scheduled`, `archived`) |
| `locale` | string | `'en'` | Filter by locale |
| `page` | number | `1` | Page number |
| `limit` | number | `20` | Items per page |

**Example Request**:
```bash
GET /api/v1/pages?status=published&locale=en&page=1&limit=10
```

**Example Response**:
```json
{
  "pages": [
    {
      "id": "550e8400-e29b-41d4-a716-446655440000",
      "slug": "about-us",
      "title": "About Us",
      "blocks": [...],
      "locale": "en",
      "status": "published",
      "seo_title": "About Our Company",
      "seo_description": "Learn about our mission and values",
      "author_id": "user-123",
      "created_at": "2025-01-15T10:30:00Z",
      "updated_at": "2025-01-20T14:45:00Z"
    }
  ],
  "pagination": {
    "page": 1,
    "limit": 10,
    "total": 25,
    "totalPages": 3
  }
}
```

---

### Create Page

**POST** `/api/v1/pages`

Creates a new page.

**Request Body**:
```typescript
interface CreatePageRequest {
  slug: string          // Required: URL-friendly identifier
  title: string         // Required: Page title
  blocks?: BlockInstance[]  // Optional: Initial blocks
  locale?: string       // Optional: Default 'en'
  status?: 'draft' | 'published' | 'scheduled' | 'archived'  // Optional: Default 'draft'
  seoTitle?: string     // Optional: SEO title
  seoDescription?: string  // Optional: Meta description
  seoKeywords?: string  // Optional: Meta keywords
  ogImage?: string      // Optional: Open Graph image URL
}
```

**Example Request**:
```bash
POST /api/v1/pages
Content-Type: application/json

{
  "slug": "contact",
  "title": "Contact Us",
  "blocks": [
    {
      "id": "block-1",
      "blockSlug": "hero",
      "props": {
        "title": "Get in Touch",
        "content": "We'd love to hear from you"
      }
    }
  ],
  "status": "draft"
}
```

**Example Response** (201 Created):
```json
{
  "id": "550e8400-e29b-41d4-a716-446655440001",
  "slug": "contact",
  "title": "Contact Us",
  "blocks": [...],
  "locale": "en",
  "status": "draft",
  "author_id": "current-user-id",
  "created_at": "2025-01-21T10:00:00Z",
  "updated_at": "2025-01-21T10:00:00Z"
}
```

**Validation Errors**:
- `400 Bad Request`: Invalid data or Zod validation failure
- `400 Bad Request` (`VALIDATION_ERROR`, `details[].path` is `['slug']`): the slug is not valid or is reserved (see Slug format and Reserved Slugs)
- `400 Bad Request`: Slug already exists for this locale

---

### Get Page

**GET** `/api/v1/pages/:id`

Retrieves a single page by ID.

**Example Request**:
```bash
GET /api/v1/pages/550e8400-e29b-41d4-a716-446655440000
```

**Example Response**:
```json
{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "slug": "about-us",
  "title": "About Us",
  "blocks": [
    {
      "id": "abc-123",
      "blockSlug": "hero",
      "props": {
        "title": "About Our Company",
        "content": "We build amazing products",
        "cta.text": "Learn More",
        "cta.link": "/products"
      }
    },
    {
      "id": "def-456",
      "blockSlug": "features-grid",
      "props": {
        "title": "Our Values",
        "items": [
          { "icon": "Heart", "title": "Passion", "description": "We love what we do" }
        ]
      }
    }
  ],
  "locale": "en",
  "status": "published",
  "seo_title": "About Our Company",
  "seo_description": "Learn about our mission",
  "author_id": "user-123",
  "created_at": "2025-01-15T10:30:00Z",
  "updated_at": "2025-01-20T14:45:00Z"
}
```

**Errors**:
- `404 Not Found`: Page not found

---

### Update Page

**PATCH** `/api/v1/pages/:id`

Updates an existing page.

**Request Body**:
```typescript
interface UpdatePageRequest {
  slug?: string
  title?: string
  blocks?: BlockInstance[]
  status?: 'draft' | 'published' | 'scheduled' | 'archived'
  seoTitle?: string
  seoDescription?: string
  seoKeywords?: string
  ogImage?: string
  settings?: PageSettings  // only settings.customFields is kept, as the customFields meta
}
```

**Example Request**:
```bash
PATCH /api/v1/pages/550e8400-e29b-41d4-a716-446655440000
Content-Type: application/json

{
  "title": "About Us - Updated",
  "blocks": [...],
  "status": "published"
}
```

**Example Response**:
```json
{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "slug": "about-us",
  "title": "About Us - Updated",
  "blocks": [...],
  "status": "published",
  "updated_at": "2025-01-21T15:00:00Z"
}
```

**Errors**:
- `400 Bad Request`: Invalid data
- `400 Bad Request`: Slug conflict
- `404 Not Found`: Page not found

---

### Delete Page

**DELETE** `/api/v1/pages/:id`

Deletes a page.

**Example Request**:
```bash
DELETE /api/v1/pages/550e8400-e29b-41d4-a716-446655440000
```

**Example Response** (204 No Content):
```text
(empty body)
```

**Errors**:
- `404 Not Found`: Page not found

---

### Validate Slug

**POST** `/api/v1/pages/validate-slug`

Checks if a slug is available and valid.

**Request Body**:
```typescript
interface ValidateSlugRequest {
  slug: string
  locale?: string        // Default 'en'
  currentPageId?: string // Exclude this page from check (for edits)
}
```

**Example Request**:
```bash
POST /api/v1/pages/validate-slug
Content-Type: application/json

{
  "slug": "about-us",
  "locale": "en"
}
```

**Example Response**:
```json
{
  "valid": true,
  "available": false,
  "error": "Slug already exists",
  "suggestions": ["about-us-2", "about-company", "our-story"]
}
```

## Data Structures

### BlockInstance

```typescript
interface BlockInstance {
  id: string           // UUID for this instance
  blockSlug: string    // References block type (e.g., 'hero')
  props: Record<string, unknown>  // Block configuration
}
```

### PageSettings

```typescript
// What the editor sends in `settings`. `seo` is not stored (the SEO panel writes the seoTitle, seoDescription,
// seoKeywords, ogImage, noindex and nofollow columns); `customFields` is kept as the `customFields` meta.
interface PageSettings {
  seo: {
    title?: string
    description?: string
    keywords?: string
    ogImage?: string
    noindex?: boolean
    nofollow?: boolean
  }
  customFields: Array<{
    key: string
    value: string
  }>
}
```

## Database Schema

```sql
CREATE TABLE pages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug VARCHAR(255) NOT NULL,
  title VARCHAR(255) NOT NULL,
  blocks JSONB NOT NULL DEFAULT '[]'::JSONB,
  locale VARCHAR(10) NOT NULL DEFAULT 'en',

  -- SEO fields
  seo_title VARCHAR(255),
  seo_description TEXT,
  seo_keywords TEXT,
  og_image TEXT,
  noindex BOOLEAN DEFAULT FALSE,
  nofollow BOOLEAN DEFAULT FALSE,

  -- Meta
  status VARCHAR(50) NOT NULL DEFAULT 'draft',
  author_id TEXT REFERENCES users(id),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),

  -- Constraints
  CONSTRAINT unique_slug_locale UNIQUE(slug, locale),
  CONSTRAINT valid_slug CHECK (slug ~ '^[a-z0-9\-]+$')  -- see "The constraint follows allowNestedSlugs"
);
```

## Slug format

A public entity's slug (pages, posts and any custom entity with a `slug` field and `access.public` or a base path) is validated on `POST` and `PATCH` and in the page builder:
lowercase letters, digits and hyphens, 2 to 100 characters, no leading, trailing or repeated hyphen, which is the `^[a-z0-9\-]+$` the templates' database constraints enforce, a little stricter.
A dot is not allowed (`v1.2` is not a slug; use `v1-2`). The error is `400` with `details[].path` `['slug']` and the reason as its message. Existing rows are not rewritten: find the
ones that would be refused if their slug were written again with `SELECT id, slug FROM pages WHERE slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR length(slug) NOT BETWEEN 2 AND 100`.
A slug that is not changing is never judged: editing such a page in the builder, or a `PATCH` that carries its stored slug, works; only a change to the slug is validated.
The 100-character cap is new for blog posts and categories, whose columns allow more.

### The constraint follows whether the entity accepts nested slugs

The pages table's `valid_slug` CHECK follows whether the pages entity accepts nested slugs: a base path other than `/`, or `access.allowNestedSlugs: true` at the root. Without them it allows one segment, `^[a-z0-9-]+$`; with them, segments of the same characters joined by single `/` (`^[a-z0-9-]+(/[a-z0-9-]+)*$`): `qa/home` is stored, `/qa`, `qa/` and `qa//home` are not. The application judges more (each segment 2 to 100 characters, 100 for the whole slug, no leading, trailing or repeated hyphen, reserved first segment); the constraint is the looser safety net.

Migration `004_pages_slug_check` of the pages entity replaces the constraint when `pnpm db:migrate` runs it: the runner reads `access.basePath` (or `builder.public.basePath`) and `access.allowNestedSlugs` from `entities/pages/pages.config.ts` and passes the result to the migration. Only literals count; if the config cannot be read the runner prints one warning and the single-segment rule applies. The constraint is added `NOT VALID`, so rows already stored never stop the migration. A migration runs once: after you change the config, replace the constraint yourself.

To allow nested slugs:

```sql
ALTER TABLE public.pages DROP CONSTRAINT IF EXISTS valid_slug;
ALTER TABLE public.pages ADD CONSTRAINT valid_slug CHECK (slug ~ '^[a-z0-9-]+(/[a-z0-9-]+)*$') NOT VALID;
```

To go back to one segment:

```sql
ALTER TABLE public.pages DROP CONSTRAINT IF EXISTS valid_slug;
ALTER TABLE public.pages ADD CONSTRAINT valid_slug CHECK (slug ~ '^[a-z0-9-]+$') NOT VALID;
```

Before going back, rename or remove the pages whose slug has a `/` (`SELECT id, slug FROM public.pages WHERE slug LIKE '%/%'`): the constraint is not checked on them until they change, but any `UPDATE` of such a row then fails `valid_slug`, so they can no longer be edited.

## Reserved Slugs

A page at the site root cannot take a slug a route already answers (Next serves a static segment before the generated `(public)/[slug]` page):

- core's top-level routes: `api`, `dashboard`, `superadmin`, `devtools`, `docs`, `login`, `signup`, `forgot-password`, `reset-password`, `verify-email`, `accept-invite`, `auth-error`, `403`, `public`, `_next`
- the first segment of the base path of every other registered entity (`blog` when posts are served at `/blog`)

Other words (`home`, `v1`, `index`...) are allowed. Routes a project adds under `templates/` are the project's to avoid. The list is `core/lib/constants/reserved-slugs.ts`. These are refused for entities served at the site root (`basePath: '/'`); a post at `/blog/dashboard` does not shadow a route.

## Error Responses

All errors follow this format:

```json
{
  "error": "Error type",
  "message": "Human-readable description",
  "details": [...]  // Optional: Zod validation errors
}
```

**Common Status Codes**:
- `400 Bad Request`: Validation error
- `401 Unauthorized`: Not authenticated
- `404 Not Found`: Resource not found
- `500 Internal Server Error`: Server error

## Usage Examples

### JavaScript/TypeScript

```typescript
// Create a page
const response = await fetch('/api/v1/pages', {
  method: 'POST',
  credentials: 'include',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    slug: 'new-page',
    title: 'My New Page',
    blocks: [],
  }),
})
const page = await response.json()

// Update page blocks
await fetch(`/api/v1/pages/${page.id}`, {
  method: 'PATCH',
  credentials: 'include',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    blocks: [
      { id: 'block-1', blockSlug: 'hero', props: { title: 'Hello' } }
    ],
    status: 'published',
  }),
})

// List published pages
const listResponse = await fetch('/api/v1/pages?status=published', {
  credentials: 'include',
})
const { pages, pagination } = await listResponse.json()
```

### Using TanStack Query (React)

```typescript
// In your React component
const { data, isLoading } = useQuery({
  queryKey: ['pages', { published: true }],
  queryFn: async () => {
    const res = await fetch('/api/v1/pages?status=published', {
      credentials: 'include',
    })
    return res.json()
  },
})

const saveMutation = useMutation({
  mutationFn: async (data) => {
    const res = await fetch(`/api/v1/pages/${pageId}`, {
      method: 'PATCH',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    })
    return res.json()
  },
  onSuccess: () => {
    queryClient.invalidateQueries({ queryKey: ['pages'] })
  },
})
```

## Next Steps

1. **[Public Rendering](./07-public-rendering.md)** - How pages are displayed publicly
2. **[Block System](./03-block-system.md)** - Understanding blocks
3. **[User Guide](./08-user-guide.md)** - Creating pages in the editor

---

> **Security Note**: The API validates that users are authenticated for all operations. Entity authors are tracked via `userId` for audit purposes.

> **Builder Note**: The `blocks` field is only processed when the `x-builder-source` header is present. Direct API calls without this header cannot modify blocks.

**Last Updated**: 2025-12-17
**Version**: 1.2.0
**Status**: Stable
