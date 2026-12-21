# Plugin Lifecycle

## Introduction

A plugin declares lifecycle hooks in the `hooks` field of its `plugin.config.ts`. This document covers which hooks run, when, and how to write them.

**What runs today:**
- **`onLoad`** runs once per server, at startup. It is the only hook core invokes.
- **`onActivate`, `onDeactivate` and `onUnload`** are accepted by the `PluginHooks` type but nothing calls them. Do not put work in them that the plugin depends on.

```typescript
// packages/core/src/types/plugin.ts
export interface PluginHooks {
  onLoad?: () => Promise<void>
  onActivate?: () => Promise<void>    // typed, never invoked
  onDeactivate?: () => Promise<void>  // typed, never invoked
  onUnload?: () => Promise<void>      // typed, never invoked
}
```

There is no build-time hook: validation at build time comes from the registry build (`pnpm exec nextspark generate` or `pnpm exec nextspark registry:build`), not from code in the plugin.

---

## `onLoad` - Server Initialization Hook

**When**: Once per server, at startup. `register()` in `instrumentation.ts` calls `PluginService.initializeAll()` and awaits it, with or without `cacheComponents`. Overlapping calls share one run. It is skipped during `next build`.

**Order**: The order the project's `plugins` config lists them (the registry order). Hooks run one after another, not in parallel.

**Purpose**: Initialize connections, load configuration, check the environment.

**Context**: Server runtime (Node.js). Never in the browser and never during the build.

**Example**:
```typescript
export const aiPluginConfig: PluginConfig = {
  name: 'ai',
  version: '1.0.0',
  enabled: true,

  hooks: {
    async onLoad() {
      if (!process.env.ANTHROPIC_API_KEY) {
        console.warn('[AI Plugin] ANTHROPIC_API_KEY is not set; AI features stay unavailable')
        return
      }
      await initializeProviders()
    }
  }
}
```

### Errors

An `onLoad` that throws is logged (`[Plugin Registry] Error loading plugin <name>`) and the other plugins still load; it does not stop startup. If the initialization itself fails (not one plugin's hook), `register()` rethrows and the server does not start.

Because a thrown error only produces a log line, a plugin that cannot work without its setup should record that state and report it where it is used, rather than rely on the throw:

```typescript
let ready = false

hooks: {
  async onLoad() {
    try {
      await initialize()
      ready = true
    } catch (error) {
      console.error('[My Plugin] Initialization failed:', error)
    }
  }
}
```

### Waiting for the plugins

Code that must not run before the hooks finish can await the same call. It returns the run `register()` already started, so no hook runs twice:

```typescript
import { PluginService } from '@nextsparkjs/core/lib/services'

await PluginService.initializeAll()
```

---

> **Removing a plugin that has routes:** `nextspark prepare` (so `build` and `dev`) deletes `.next/dev` when a route file it generated is gone from `src/app`, so the type check of `next build` does not fail on the plugin's old routes. It does not do it while `next dev` runs: stop the server first. See [Restricted zones](../26-restricted-zones/01-overview.md).

---

## Best Practices

- Keep `onLoad` short: hooks run one after another and the server waits for all of them before it starts.
- Run independent setup steps of one plugin in parallel inside its `onLoad` (`Promise.all`).
- Do not rely on `onActivate`, `onDeactivate` or `onUnload` for cleanup or state: they are never called. Release resources with the process, or manage them where they are used.
- Do not rely on `onLoad` having run in code that can execute during `next build`.

---

## Troubleshooting

### `onLoad` did not run

- Check the plugin is in the registry: it is listed in the project's `plugins` config and enabled, and the registry was rebuilt (`pnpm exec nextspark generate`).
- Check the hook is under `hooks.onLoad` in `plugin.config.ts`.
- It does not run during `next build`; start the server (`pnpm dev` or `pnpm start`).
- Set `NEXTSPARK_DEBUG_PLUGINS=true` to log each plugin as it loads.

### The server logs `Error loading plugin`

That plugin's `onLoad` threw. The other plugins loaded and the server started; fix the cause shown after the message.

---

## Summary

- ✅ `onLoad`: once per server at startup, from instrumentation; skipped during `next build`; an error is logged and does not stop startup.
- ⚠️ `onActivate`, `onDeactivate`, `onUnload`: typed but never invoked.

**Next:** [Plugin API Routes](./05-plugin-api-routes.md) - Create plugin API endpoints
