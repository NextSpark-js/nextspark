/**
 * Diagnostic logging that is off by default: prints only when NEXTSPARK_DEBUG=true.
 * Errors that matter in production stay on console.error.
 */
export function debugLog(...args: unknown[]): void {
  if (process.env.NEXTSPARK_DEBUG === 'true') console.log(...args)
}
