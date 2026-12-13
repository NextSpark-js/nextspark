/**
 * Diagnostic logging that is off by default: prints only when NEXTSPARK_DEBUG is `true` or `1`.
 * Errors that matter in production stay on console.error.
 */
export function debugLog(...args: unknown[]): void {
  const flag = process.env.NEXTSPARK_DEBUG
  if (flag === 'true' || flag === '1') console.log(...args)
}
