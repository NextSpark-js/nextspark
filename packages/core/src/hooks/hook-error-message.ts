/**
 * Reading side of `HookError` (#722), a module of its own: `hookError()` is on the routes whose hooks throw it, this
 * code only where an error is shown or the API's reply is read.
 */
import { offlineText } from '../lib/api/offline'
import { hookError, type HookError, type HookErrorCode } from './hook-error'

type Translator = {
  (key: string, values?: Record<string, string>): string
  has?: (key: string) => boolean
}

/**
 * The text to show for a failed hook call, first match wins:
 * `<prefix>.<apiCode>` (the API's own error code), `<prefix>.<code>` (the hook's code), the text the API sent, the
 * English message of the error. The API's texts are English, so the catalog goes first: a code without a catalog
 * text is the way to show the API's wording. Before all of them: with no connection the text is the "offline" one
 * (`lib/api/offline.ts`), the same for every action.
 */
export function hookErrorMessage(error: unknown, t: Translator, fallback = '', prefix = 'errors'): string {
  const offline = offlineText(error)
  if (offline) return offline
  if (error instanceof Error && 'code' in error && error.name === 'HookError') {
    const { code, apiCode, values } = error as HookError
    const key = [apiCode, code].map(name => `${prefix}.${name}`).find(name => t.has?.(name))
    return key ? t(key, values) : error.message
  }
  return error instanceof Error && error.message ? error.message : fallback
}

/** The error of a failed response: `hookError()` with its status and the `error` text and `code` of its JSON body. */
export async function requestError(code: HookErrorCode, message: string, response: Response) {
  const body = await response.json().catch(() => null)
  return hookError(code, message, { status: response.status, serverMessage: body?.error || undefined, apiCode: body?.code })
}
