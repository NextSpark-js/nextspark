/**
 * Resolve hook for a node:test file that loads core's client code in process (session-server-snapshot.test.ts).
 * The auth client asks `lib/mcp/oauth/built` whether the project was built with MCP browser sign-in, and that
 * module reads the generated `@nextsparkjs/registries/features`, which exists only in a prepared project. This
 * answers it with the stub next to this file; every other specifier resolves as usual.
 */
export async function resolve(specifier, context, nextResolve) {
  if (specifier === '@nextsparkjs/registries/features') {
    return { url: new URL('./features.mjs', import.meta.url).href, shortCircuit: true }
  }
  return nextResolve(specifier, context)
}
