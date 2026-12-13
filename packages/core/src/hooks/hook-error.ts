/**
 * Typed errors for client hooks (#722). A hook throws a `HookError` (made by `hookError()`) with a stable `code` and its English
 * `message` (unchanged, so existing code that reads `error.message` keeps working). The component that shows the
 * error calls `hookErrorMessage(error, t)` with a translator whose namespace holds `errors.<CODE>` keys; without
 * such a key (a language that has no translation yet) the English message is shown.
 */

export type HookErrorCode =
  | 'ENTITY_LIST_FAILED'
  | 'ENTITY_FETCH_FAILED'
  | 'ENTITY_NOT_FOUND'
  | 'ENTITY_CREATE_FAILED'
  | 'ENTITY_UPDATE_FAILED'
  | 'ENTITY_DELETE_FAILED'
  | 'ENTITY_BULK_DELETE_FAILED'
  | 'PROFILE_FETCH_FAILED'
  | 'PROFILE_UPDATE_FAILED'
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
  /** Values for the `{placeholders}` of the translated text. */
  values?: Record<string, string>
}

/** A plain `Error` with the fields of `HookError` (a function, not a class: it adds the least code to a route). */
export function hookError(
  code: HookErrorCode,
  fallbackMessage: string,
  options: { status?: number; serverMessage?: string; values?: Record<string, string> } = {}
): HookError {
  return Object.assign(new Error(options.serverMessage || fallbackMessage), { name: 'HookError', code, ...options })
}
