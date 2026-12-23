/**
 * Typed errors for client hooks (#722). A hook throws a `HookError` (made by `hookError()`) with a `code` and its
 * English `message` (unchanged, so existing code that reads `error.message` keeps working). The component that shows
 * the error calls `hookErrorMessage(error, t)` with a translator whose namespace holds `errors.<CODE>` keys; without
 * such a key (a language that has no translation yet) the English message is shown.
 *
 * The codes are stable: a code is never renamed or removed, and new ones may be added. `ENTITY_REQUEST_FAILED` has no
 * catalog text on purpose: it carries the API's own message.
 */

export type HookErrorCode =
  | 'ENTITY_LIST_FAILED'
  | 'ENTITY_FETCH_FAILED'
  | 'ENTITY_NOT_FOUND'
  | 'ENTITY_CREATE_FAILED'
  | 'ENTITY_UPDATE_FAILED'
  | 'ENTITY_DELETE_FAILED'
  | 'ENTITY_BULK_DELETE_FAILED'
  | 'ENTITY_UNAUTHORIZED'
  | 'ENTITY_FORBIDDEN'
  | 'ENTITY_ITEM_NOT_FOUND'
  | 'ENTITY_INVALID_DATA'
  | 'ENTITY_SERVER_ERROR'
  | 'ENTITY_REQUEST_FAILED'
  | 'TEAM_MEMBERS_FETCH_FAILED'
  | 'TEAM_MEMBER_INVITE_FAILED'
  | 'TEAM_MEMBER_ROLE_UPDATE_FAILED'
  | 'TEAM_MEMBER_REMOVE_FAILED'
  | 'TEAM_OWNERSHIP_TRANSFER_FAILED'
  | 'TEAM_INVITATIONS_FETCH_FAILED'
  | 'TEAM_INVITATION_ACCEPT_FAILED'
  | 'TEAM_INVITATION_DECLINE_FAILED'

export interface HookError extends Error {
  code: HookErrorCode
  status?: number
  /** Text the API sent for this failure: shown as is, it is the server's wording. */
  serverMessage?: string
  /** The `code` of the API's error body (`ALREADY_MEMBER`, `HTTP_403`, ...): a catalog key of that name wins. */
  apiCode?: string
  /** Values for the `{placeholders}` of the translated text. */
  values?: Record<string, string>
  /** What made the request fail before an answer came (the `TypeError` `fetch` rejected with). */
  cause?: unknown
}

/** A plain `Error` with the fields of `HookError` (a function, not a class: it adds the least code to a route). */
export function hookError(
  code: HookErrorCode,
  fallbackMessage: string,
  options: { status?: number; serverMessage?: string; apiCode?: string; values?: Record<string, string>; cause?: unknown } = {}
): HookError {
  return Object.assign(new Error(options.serverMessage || fallbackMessage), { name: 'HookError', code, ...options })
}
