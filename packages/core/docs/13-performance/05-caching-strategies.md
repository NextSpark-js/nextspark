# Caching Strategies

## Introduction

Caching is a **multi-layer optimization strategy** that dramatically reduces latency by serving data from faster storage layers. Our architecture implements caching at four distinct levels, each serving a specific purpose in the performance hierarchy.

**Core Principle:** Cache at the appropriate layer to minimize latency while maintaining data freshness.

---

## The Caching Hierarchy

### Five-Layer Strategy

```text
(Ordered from fastest to slowest; no latencies are quoted because the repository does not measure them.)
User Request
      ↓
┌─────────────────────────────────────────────────────────┐
│  Layer 1: BROWSER CACHE                                 │
│  • HTTP Cache-Control headers                          │
│  • Service Workers / PWA cache                         │
│  • Fastest, but shared across users                    │
└─────────────────────────────────────────────────────────┘
      ↓ (Cache Miss)
┌─────────────────────────────────────────────────────────┐
│  Layer 2: CLIENT STATE                                  │
│  • TanStack Query cache                                │
│  • React state / Context                               │
│  • User-specific, in-memory                            │
└─────────────────────────────────────────────────────────┘
      ↓ (Cache Miss)
┌─────────────────────────────────────────────────────────┐
│  Layer 3: SERVER CACHE                                   │
│  • Next.js server cache ('use cache')                  │
│  • React cache() API                                   │
│  • Registry System (build-time)                        │
└─────────────────────────────────────────────────────────┘
      ↓ (Cache Miss)
┌─────────────────────────────────────────────────────────┐
│  Layer 3.5: DISTRIBUTED CACHE                          │
│  • L1: In-memory (per instance)                        │
│  • L2: Redis/Upstash (shared across instances)         │
│  • Tag-based invalidation                              │
└─────────────────────────────────────────────────────────┘
      ↓ (Cache Miss)
┌─────────────────────────────────────────────────────────┐
│  Layer 4: CDN CACHE                                       │
│  • Vercel Edge Network                                 │
│  • Geographic distribution                             │
│  • Public/static assets                                │
└─────────────────────────────────────────────────────────┘
      ↓ (Cache Miss)
┌─────────────────────────────────────────────────────────┐
│  DATABASE                                                 │
│  • PostgreSQL with connection pooling                  │
│  • Last resort, slowest                                │
└─────────────────────────────────────────────────────────┘
```

---

## Layer 1: Browser Caching

### HTTP Cache-Control Headers

Control how browsers and CDNs cache responses:

```typescript
// api/tasks/route.ts
import { NextRequest, NextResponse } from 'next/server'

export async function GET(request: NextRequest) {
  const tasks = await getTasks()

  return NextResponse.json(
    { success: true, data: tasks },
    {
      headers: {
        // Browser cache for 60s, CDN for 120s
        'Cache-Control': 'public, max-age=60, s-maxage=120, stale-while-revalidate=86400',
        'Vary': 'Authorization',  // Cache per user
      }
    }
  )
}
```

**Header Breakdown:**

| Directive | Purpose | Duration |
|-----------|---------|----------|
| `public` | Can be cached by any cache | - |
| `private` | Cache only in browser (user-specific) | - |
| `max-age=60` | Browser cache TTL | 60 seconds |
| `s-maxage=120` | CDN cache TTL | 120 seconds |
| `stale-while-revalidate=86400` | Serve stale while updating | 24 hours |
| `no-cache` | Revalidate before using cache | - |
| `no-store` | Never cache | - |

### When to Use Each

```typescript
// ✅ CORRECT - Public, rarely-changing data
// Cache for 1 hour
headers: {
  'Cache-Control': 'public, max-age=3600, s-maxage=7200'
}

// ✅ CORRECT - User-specific data
// Cache in browser only for 5 minutes
headers: {
  'Cache-Control': 'private, max-age=300'
}

// ✅ CORRECT - Dynamic, frequently-changing data
// Revalidate every time, but allow stale
headers: {
  'Cache-Control': 'public, max-age=0, s-maxage=60, stale-while-revalidate=600'
}

// ✅ CORRECT - Never cache sensitive data
headers: {
  'Cache-Control': 'no-store, no-cache, must-revalidate'
}
```

### ETag Validation

Efficient cache revalidation with ETags:

```typescript
import crypto from 'crypto'

function generateETag(data: any): string {
  return crypto
    .createHash('md5')
    .update(JSON.stringify(data))
    .digest('hex')
}

export async function GET(request: NextRequest) {
  const tasks = await getTasks()
  const etag = generateETag(tasks)

  // Check if client has current version
  const clientETag = request.headers.get('if-none-match')

  if (clientETag === etag) {
    // Data unchanged - return 304 Not Modified
    return new NextResponse(null, { status: 304 })
  }

  // Data changed - return full response
  return NextResponse.json(
    { success: true, data: tasks },
    { headers: { 'ETag': etag, 'Cache-Control': 'private, max-age=300' } }
  )
}
```

---

## Layer 2: TanStack Query Caching

### Client-Side Query Cache

TanStack Query v5.85 provides powerful client-side caching:

```typescript
// core/hooks/useEntityQuery.ts
import { useQuery } from '@tanstack/react-query'

export function useEntityQuery(options: UseEntityQueryOptions) {
  const {
    entityConfig,
    pageSize = 10,
    search = '',
    filters = {},
    sort = null,
    staleTime = 1000 * 60 * 5,  // 5 minutes
    gcTime = 1000 * 60 * 60,     // 1 hour
  } = options

  const { user } = useAuth()

  // Query key determines cache identity
  const queryKey = [
    'entity',
    entityConfig.slug,
    {
      pageSize,
      search,
      filters,
      sort,
    },
  ]

  return useQuery({
    queryKey,
    queryFn: async () => {
      const params = new URLSearchParams({
        limit: String(pageSize),
        ...(search && { search }),
        ...(sort && {
          sortBy: sort.field,
          sortOrder: sort.direction
        }),
      })

      const response = await fetch(`/api/v1/${entityConfig.slug}?${params}`)
      if (!response.ok) throw new Error('Failed to fetch')
      
      return response.json()
    },
    enabled: !!user,
    staleTime,  // Data fresh for 5 minutes
    gcTime,     // Keep in cache for 1 hour after unused
  })
}
```

### staleTime vs gcTime

```typescript
const CACHE_CONFIG = {
  // staleTime: How long data is considered "fresh"
  // During this time, no refetch occurs
  staleTime: {
    static: 1000 * 60 * 60,      // 1 hour (rarely changes)
    normal: 1000 * 60 * 5,        // 5 minutes (typical data)
    realtime: 1000 * 30,          // 30 seconds (frequent updates)
    never: 0,                     // Always stale, refetch on mount
  },
  
  // gcTime (garbage collection time): How long unused data stays in cache
  // After this, data is removed from memory
  gcTime: {
    longLived: 1000 * 60 * 60 * 24,  // 24 hours
    normal: 1000 * 60 * 60,           // 1 hour
    shortLived: 1000 * 60 * 10,       // 10 minutes
  },
}

// Examples

// Rarely-changing entity config
useQuery({
  queryKey: ['entity-config', 'tasks'],
  queryFn: fetchConfig,
  staleTime: 1000 * 60 * 60,  // Fresh for 1 hour
  gcTime: 1000 * 60 * 60 * 24, // Keep for 24 hours
})

// User tasks (changes moderately)
useQuery({
  queryKey: ['tasks', userId],
  queryFn: fetchTasks,
  staleTime: 1000 * 60 * 5,    // Fresh for 5 minutes
  gcTime: 1000 * 60 * 60,       // Keep for 1 hour
})

// Real-time notifications (frequent updates)
useQuery({
  queryKey: ['notifications', userId],
  queryFn: fetchNotifications,
  staleTime: 1000 * 30,         // Fresh for 30 seconds
  gcTime: 1000 * 60 * 10,       // Keep for 10 minutes
  refetchInterval: 1000 * 60,   // Poll every minute
})
```

### Cache Invalidation Patterns

```typescript
import { useMutation, useQueryClient } from '@tanstack/react-query'

function useCreateTask() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (task: NewTask) => {
      const response = await fetch('/api/v1/tasks', {
        method: 'POST',
        body: JSON.stringify(task),
      })
      return response.json()
    },
    onSuccess: (newTask) => {
      // Strategy 1: Invalidate to trigger refetch
      queryClient.invalidateQueries({
        queryKey: ['entity', 'tasks']
      })

      // Strategy 2: Optimistic update (instant UI)
      queryClient.setQueryData(
        ['entity', 'tasks'],
        (old: any) => ({
          ...old,
          items: [newTask, ...old.items],
          total: old.total + 1,
        })
      )
    },
  })
}
```

### Prefetching Data

```typescript
// Prefetch data before user needs it
function TaskListPage() {
  const queryClient = useQueryClient()

  const prefetchTask = (taskId: string) => {
    queryClient.prefetchQuery({
      queryKey: ['task', taskId],
      queryFn: () => fetch(`/api/v1/tasks/${taskId}`).then(r => r.json()),
      staleTime: 1000 * 60 * 5,
    })
  }

  return (
    <div>
      {tasks.map(task => (
        <div
          key={task.id}
          onMouseEnter={() => prefetchTask(task.id)}  // Prefetch on hover
        >
          <Link href={`/tasks/${task.id}`}>{task.title}</Link>
        </div>
      ))}
    </div>
  )
}
```

---

## Layer 3: Next.js Server Caching

### Next.js 16 Server Cache

Next.js 16 does **not** cache `fetch` responses or route handlers by default. A page is still prerendered at build time up to the first read of uncached or request-time data; that data is fetched per request until you opt in. How you opt in depends on `cacheComponents` in `next.config.mjs`:

- **`cacheComponents: true`** (the default for new NextSpark projects, see the [PPR Migration Guide](./ppr-migration.md)): mark a component or function with `'use cache'`, set how long it lives with `cacheLife` and name it with `cacheTag`. Wrap any component that reads uncached or request-time data in `<Suspense>`: its fallback goes into the static shell and the component streams in at request time.
- **`cacheComponents` off (legacy ISR)**: opt in per request with the `fetch` options below, or per route with segment config such as `revalidate`.

```typescript
// templates/dashboard/page.tsx
import { Suspense } from 'react'
import { cacheLife, cacheTag } from 'next/cache'

// ✅ Cache Components: cached for an hour, tagged for invalidation
async function getTasks() {
  'use cache'
  cacheLife('hours')
  cacheTag('tasks')
  const response = await fetch('https://api.example.com/tasks')
  return response.json()
}

// ✅ Not cached: renders on every request, streams inside <Suspense>
async function Notifications() {
  const notifications = await fetch('https://api.example.com/notifications').then(r => r.json())
  return <ul>{/* ... */}</ul>
}

export default async function DashboardPage() {
  const tasks = await getTasks()

  return (
    <div>
      {/* ... uses tasks */}
      <Suspense fallback={null}>
        <Notifications />
      </Suspense>
    </div>
  )
}
```

With `cacheComponents` off, `fetch(url, { next: { revalidate: 3600 } })` revalidates hourly and `fetch(url, { cache: 'force-cache' })` caches until it is invalidated.

### React cache() API

Deduplicate requests within a single render:

```typescript
import { cache } from 'react'

// ✅ Deduplicated across multiple calls in same request
const getUser = cache(async (userId: string) => {
  console.log('Fetching user:', userId)  // Only logs once per request
  
  const user = await fetch(`/api/users/${userId}`)
  return user.json()
})

// Called multiple times, fetches once
async function UserProfile({ userId }: { userId: string }) {
  const user = await getUser(userId)  // First call
  return <div>{user.name}</div>
}

async function UserAvatar({ userId }: { userId: string }) {
  const user = await getUser(userId)  // Cached, no second fetch
  return <img src={user.avatar} />
}
```

### Caching Database Queries

With Cache Components, put `'use cache'` on the function that runs the query (see above). `unstable_cache` is the older API for projects with `cacheComponents` off:

```typescript
import { unstable_cache } from 'next/cache'
import { query } from '@nextsparkjs/core/lib/db'

// ✅ Cache database query results
const getCachedTasks = unstable_cache(
  async (userId: string) => {
    return await query('SELECT * FROM tasks WHERE "userId" = $1', [userId])
  },
  ['tasks'],           // Cache key
  {
    revalidate: 60,    // Revalidate every 60 seconds
    tags: ['tasks'],   // Tags for invalidation
  }
)

// Usage
export default async function TasksPage({ userId }: { userId: string }) {
  const tasks = await getCachedTasks(userId)
  
  return <TaskList tasks={tasks} />
}
```

### Cache Invalidation with Tags

```typescript
import { revalidateTag, revalidatePath } from 'next/cache'

// After creating a task
export async function POST(request: NextRequest) {
  const task = await createTask(data)

  // Invalidate all queries tagged 'tasks'. Next.js 16 requires the second
  // argument: 'max' serves the stale entry while the new one is fetched.
  // In a Server Action, updateTag('tasks') expires it immediately instead.
  revalidateTag('tasks', 'max')

  // Or invalidate specific path
  revalidatePath('/dashboard/tasks')

  return NextResponse.json({ success: true, data: task })
}
```

---

## Layer 3.5: Distributed Cache (Two-Tier)

### L1 Memory + L2 Redis Architecture

For multi-instance deployments, the distributed cache provides shared caching across server instances:

```text
┌─────────────────────────────────────────────────────────────┐
│  L1: MEMORY CACHE (per instance)                            │
│  • Fastest access (in-process)                               │
│  • LRU eviction (10K entries max)                          │
│  • Tag-based invalidation                                   │
└─────────────────────────────────────────────────────────────┘
        ↓ (Cache Miss)
┌─────────────────────────────────────────────────────────────┐
│  L2: REDIS (shared across instances)                        │
│  • Upstash Redis REST API                                  │
│  • Distributed cache coherence                             │
│  • Persistent across deployments                            │
│  • Tag index for bulk invalidation                          │
└─────────────────────────────────────────────────────────────┘
        ↓ (Cache Miss)
┌─────────────────────────────────────────────────────────────┐
│  DATABASE / EXTERNAL API                                    │
│  • PostgreSQL with pooling                                  │
│  • External service calls                                   │
└─────────────────────────────────────────────────────────────┘
```

### Basic Usage

```typescript
import {
  cacheGet,
  cacheSet,
  cacheDelete,
  cacheInvalidateByTag,
  createCacheKey,
} from '@nextsparkjs/core/lib/api'

// Store data with 5 minute TTL
await cacheSet('user:123', userData, 300)

// Retrieve data (checks L1 first, then L2)
const user = await cacheGet<UserData>('user:123')

// Delete specific key
await cacheDelete('user:123')

// Create namespaced keys
const key = createCacheKey('users', tenantId, 'profile')
// Result: 'users:tenant-1:profile'
```

### Tag-Based Invalidation

Tags allow efficient bulk cache invalidation:

```typescript
// Cache with tags
await cacheSet('user:1', user1, 300, ['users', 'team:alpha'])
await cacheSet('user:2', user2, 300, ['users', 'team:alpha'])
await cacheSet('user:3', user3, 300, ['users', 'team:beta'])

// Invalidate all users (clears user:1, user:2, user:3)
await cacheInvalidateByTag('users')

// Invalidate specific team (clears user:1, user:2)
await cacheInvalidateByTag('team:alpha')
```

### Common Patterns

```typescript
// Pattern 1: Entity caching
async function getEntityById(entity: string, id: string) {
  const cacheKey = createCacheKey(entity, id)

  // Try cache first
  const cached = await cacheGet(cacheKey)
  if (cached) return cached

  // Fetch from database
  const data = await db.query(...)

  // Cache for 5 minutes with entity tag
  await cacheSet(cacheKey, data, 300, [entity, `${entity}:${id}`])

  return data
}

// Pattern 2: Invalidate on mutation
async function updateEntity(entity: string, id: string, data: any) {
  await db.update(...)

  // Invalidate specific record
  await cacheDelete(createCacheKey(entity, id))

  // Or invalidate all of this entity type
  await cacheInvalidateByTag(entity)
}

// Pattern 3: Cache API responses
export async function GET(request: NextRequest) {
  const cacheKey = `api:${request.nextUrl.pathname}`

  const cached = await cacheGet(cacheKey)
  if (cached) {
    return NextResponse.json(cached)
  }

  const data = await fetchData()
  await cacheSet(cacheKey, data, 60, ['api-responses'])

  return NextResponse.json(data)
}
```

### Configuration

The distributed cache requires Redis (Upstash) credentials:

```bash
# .env
UPSTASH_REDIS_REST_URL=https://your-instance.upstash.io
UPSTASH_REDIS_REST_TOKEN=your-token
```

Without Redis configured, the cache gracefully falls back to L1 (memory-only) mode.

### Monitoring Cache Health

```typescript
import { getCacheStats, isDistributedCacheAvailable } from '@nextsparkjs/core/lib/api'

// Check if Redis is available
const distributed = await isDistributedCacheAvailable()
// true if Redis is configured and connected

// Get cache statistics
const stats = await getCacheStats()
// {
//   l1: { size: 150, maxSize: 10000, tagCount: 12 },
//   l2Available: true
// }
```

### When to Use Distributed Cache

| Use Case | Recommended | Reason |
|----------|-------------|--------|
| **Rate limiting** | ✅ Yes | Already uses Redis via `@upstash/ratelimit` |
| **API response cache** | ✅ Yes | Reduces database load across instances |
| **Session data** | ❌ No | Use Better Auth session store |
| **Entity configs** | ❌ No | Use Registry System (build-time) |
| **User preferences** | ✅ Yes | Frequently accessed, rarely changed |
| **Computed aggregates** | ✅ Yes | Expensive calculations worth caching |

---

## Layer 4: Registry System Caching

### Build-Time Precomputation

The **Registry System** provides the ultimate cache—data computed at build time:

```typescript
// ✅ Zero runtime I/O - instant access
import { ENTITY_REGISTRY } from '@nextsparkjs/registries/entity-registry'

function getEntityConfig(entityName: string) {
  return ENTITY_REGISTRY[entityName]  // O(1) lookup
}

// vs Traditional Approach (runtime discovery per entity)
async function getEntityConfigSlow(entityName: string) {
  const dir = await findEntityDirectory(entityName)
  const config = await import(configPath)
  const processed = await processConfig(config)
  const resources = await discoverResources(dir)
  const metadata = await buildMetadata(processed)
  return metadata
}
```

**Registry System Benefits:**
- no runtime discovery or filesystem I/O
- Zero filesystem I/O at runtime
- Data never stale (regenerated on build)
- Type-safe with full TypeScript autocomplete

**See:** [Registry System Introduction](../03-registry-system/01-introduction.md) for complete details.

---

## CDN Caching

### Vercel Edge Network

Static assets automatically cached at edge locations:

```typescript
// next.config.ts
const nextConfig = {
  // Images automatically optimized and cached
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'lh3.googleusercontent.com',
        pathname: '/**',
      },
    ],
  },
}

// Static files in /public automatically cached
// Cache-Control: public, max-age=31536000, immutable
```

### Custom CDN Headers

```typescript
// proxy.ts
export function proxy(request: NextRequest) {
  const response = NextResponse.next()

  // Cache static entity configs at edge
  if (request.nextUrl.pathname.startsWith('/api/entity-config/')) {
    response.headers.set(
      'Cache-Control',
      'public, s-maxage=3600, stale-while-revalidate=86400'
    )
    response.headers.set('CDN-Cache-Control', 'max-age=3600')
  }

  return response
}
```

---

## Cache Invalidation Strategies

### When to Invalidate

```typescript
const INVALIDATION_RULES = {
  // Immediate invalidation (critical data)
  onCreate: ['entity-list', 'entity-count'],
  onUpdate: ['entity-detail', 'entity-list'],
  onDelete: ['entity-list', 'entity-count', 'entity-detail'],
  
  // Time-based invalidation (non-critical)
  configChanges: '1 hour',
  publicContent: '24 hours',
  staticAssets: 'never (versioned URLs)',
}
```

### TanStack Query Invalidation

```typescript
import { useQueryClient } from '@tanstack/react-query'

function useUpdateTask() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: updateTask,
    onSuccess: (updatedTask) => {
      // Invalidate list queries
      queryClient.invalidateQueries({
        queryKey: ['entity', 'tasks']
      })

      // Update specific task in cache
      queryClient.setQueryData(
        ['task', updatedTask.id],
        updatedTask
      )
    },
  })
}
```

### Next.js Cache Invalidation

```typescript
import { revalidateTag, revalidatePath } from 'next/cache'

// Invalidate by tag (Next.js 16 requires the second argument)
revalidateTag('tasks', 'max')

// Invalidate by path
revalidatePath('/dashboard/tasks')

// Invalidate everything (use sparingly)
revalidatePath('/', 'layout')
```

---

## Choosing the Right Cache Layer

### Decision Matrix

| Data Type | Frequency | Cache Layer | TTL |
|-----------|-----------|-------------|-----|
| **Entity configs** | Never changes | Registry (build-time) | Forever |
| **Static pages** | Rarely | CDN + Browser | 1-24 hours |
| **User lists** | Occasionally | TanStack Query | 5 minutes |
| **Entity details** | Occasionally | TanStack Query | 5 minutes |
| **Search results** | Frequently | TanStack Query | 30 seconds |
| **Real-time data** | Constantly | No cache / 0s TTL | - |

### Code Examples

```typescript
// Static config (Registry)
import { ENTITY_REGISTRY } from '@nextsparkjs/registries/entity-registry'
const config = ENTITY_REGISTRY.tasks  // Instant

// Rarely-changing (CDN + Browser)
const response = await fetch('/api/config')
// headers: Cache-Control: public, max-age=3600

// User data (TanStack Query)
const { data: tasks } = useQuery({
  queryKey: ['tasks', userId],
  queryFn: fetchTasks,
  staleTime: 1000 * 60 * 5,  // 5 minutes
})

// Real-time (No cache)
const { data: notifications } = useQuery({
  queryKey: ['notifications', userId],
  queryFn: fetchNotifications,
  staleTime: 0,  // Always stale
  refetchInterval: 30000,  // Poll every 30s
})
```

---

## Best Practices Summary

### ✅ DO

```typescript
// Use appropriate cache duration
staleTime: 1000 * 60 * 5  // 5 minutes for typical data

// Include all parameters in query key
queryKey: ['tasks', { userId, filters, sort }]

// Invalidate caches on mutations
onSuccess: () => queryClient.invalidateQueries(['tasks'])

// Use Registry System for static configs
import { ENTITY_REGISTRY } from '@nextsparkjs/registries'

// Add Cache-Control headers to API routes
headers: { 'Cache-Control': 'private, max-age=300' }

// Prefetch data before user needs it
queryClient.prefetchQuery({ queryKey, queryFn })
```

### ❌ DON'T

```typescript
// Cache user-specific data publicly
'Cache-Control': 'public, max-age=3600'  // Leaks user data!

// Forget to invalidate on mutations
// Stale data shown until TTL expires

// Use extremely long TTLs for dynamic data
staleTime: 1000 * 60 * 60 * 24  // 24 hours for user tasks?

// Miss parameters in query keys
queryKey: ['tasks']  // Missing userId, filters → wrong cache hits

// Bypass cache for static data
await fetch(url, { cache: 'no-store' })  // Static config doesn't need this
```

---

## Monitoring Cache Performance

### TanStack Query DevTools

```typescript
// app/providers.tsx
import { ReactQueryDevtools } from '@tanstack/react-query-devtools'

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      {children}
      <ReactQueryDevtools initialIsOpen={false} />
    </QueryClientProvider>
  )
}

// View cache contents, stale queries, and refetch behavior
```

### Cache Hit Metrics

```typescript
// Track cache effectiveness
const cacheMetrics = {
  tanstackQuery: {
    hits: queryClient.getQueryCache().getAll().filter(q => !q.state.isFetching).length,
    misses: queryClient.getQueryCache().getAll().filter(q => q.state.isFetching).length,
  },
}

console.log('Cache hit rate:', 
  cacheMetrics.tanstackQuery.hits / 
  (cacheMetrics.tanstackQuery.hits + cacheMetrics.tanstackQuery.misses)
)
```

---

## A cached read of a project that builds without a database

A page that reads the database while `next build` prerenders it fails the build when the database is not there yet (a Docker image, a CI job, a deploy that migrates after building). Core's archive pages handle it; a project's own cached read (a home page, a list, a feed) needs two calls from `@nextsparkjs/core/lib/build-phase-read`, and **both are required**:

- `deferWhileBuilding(error)` in the `catch` of the `'use cache'` function. A throw inside a cached function fails the build whatever the caller does. While building, it answers a marker that expires at once (so it is never cached); anywhere else it rethrows the error.
- `readOrDefer(route, read)` in the code that calls the cached function, outside any `'use cache'` function. It prints one warning naming the route and the cause, and leaves the page for request time. At request time an error is still an error.

```ts
// lib/latest-posts.ts
import { cacheLife, cacheTag } from 'next/cache'
import { deferWhileBuilding, readOrDefer, type DeferredRead } from '@nextsparkjs/core/lib/build-phase-read'
import { query } from '@nextsparkjs/core/lib/db'

async function readLatestPosts(): Promise<Post[] | DeferredRead> {
  'use cache'
  cacheLife({ stale: 300, revalidate: 3600, expire: 86400 })
  cacheTag('entity:posts')
  try {
    const { rows } = await query('select id, title, slug from posts where status = $1 order by "createdAt" desc limit 10', ['published'])
    return rows
  } catch (error) {
    return deferWhileBuilding(error)
  }
}

// In the page or component (not in a 'use cache' function)
export async function latestPosts() {
  return (await readOrDefer<Post[]>('/', readLatestPosts)) ?? []
}
```

The signatures are `deferWhileBuilding(error: unknown): DeferredRead` and `readOrDefer<T>(route: string, read: () => Promise<T | DeferredRead | null>): Promise<T | null>`.

**What a project that always builds without a database gets** (for example in Docker): the pages that read are rendered on each visit, not at build time. On the default host the read behind them is cached (one query per page and process until it expires or a write), but a CDN cannot cache the page. With `cacheComponents: false` (ISR) the page is dynamic, so every request queries, until a build that has a database. Build with the database wherever you can: the warning `the data could not be read while building` in a build log that had one means a read is failing.

## Next Steps

- **Implement caching:** Start with TanStack Query for user data
- **Add HTTP headers:** Set Cache-Control on API routes
- **Monitor effectiveness:** Use React Query DevTools
- **Optimize TTLs:** Adjust based on data freshness requirements

**Related Documentation:**
- [Performance Overview](./01-performance-overview.md) - Overall strategy
- [Registry System](../03-registry-system/01-introduction.md) - Build-time caching
- [API Caching](../05-api/13-caching-and-performance.md) - Server-side patterns

---

**Last Updated:** 2026-01-19
**Version:** 1.1.0
**Status:** Complete
**TanStack Query:** v5.85.0
**Next.js:** 15.4.6
