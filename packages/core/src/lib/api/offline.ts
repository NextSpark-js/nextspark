/**
 * A request that fails while the browser is offline. `fetch` rejects with a `TypeError` whose text depends on the
 * browser, so the text is never read: the browser's own connection state is the fact. The text shown (the
 * `permissions.offline` message, in the visitor's language) is set by the query provider, which every dashboard area
 * mounts; without it, `offlineText()` is empty and the error shows as before.
 */
let text = ''

export const setOfflineText = (value: string) => { text = value }

/**
 * The text for a failure that happened with no connection, or `''` for any other error. A `TypeError` (what `fetch`
 * rejects with) or a `HookError` (a hook that turned the failed request into its own error) count; an API error (the
 * server answered) never does.
 */
export const offlineText = (error: unknown) =>
  globalThis.navigator?.onLine === false && (error instanceof TypeError || (error as Error)?.name === 'HookError') ? text : ''
