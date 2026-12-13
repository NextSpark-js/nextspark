/**
 * Reading side of `HookError` (#722), a module of its own: `hookError()` is on the routes whose hooks throw it, this
 * code only where an error is shown or the API's reply is read.
 */
import { hookError, type HookError, type HookErrorCode } from './hook-error'

type Translator = {
  (key: string, values?: Record<string, string>): string
  has?: (key: string) => boolean
}

/**
 * The text to show for a failed hook call, first match wins:
 * `<prefix>.<apiCode>` (the API's own error code), `<prefix>.<code>` (the hook's code), the text the API sent, the
 * English message of the error. The API's texts are English, so the catalog goes first: a code without a catalog
 * text is the way to show the API's wording.
 */
export function hookErrorMessage(error: unknown, t: Translator, fallback = '', prefix = 'errors'): string {
  if (error instanceof Error && 'code' in error && error.name === 'HookError') {
    const { code, apiCode, serverMessage, values } = error as HookError
    const key = [apiCode, code].map(name => `${prefix}.${name}`).find(name => t.has?.(name))
    return key ? t(key, values) : serverMessage || error.message
  }
  return error instanceof Error && error.message ? error.message : fallback
}

/** What a failed API response says: its `error` text and its `code`, when the body is JSON and has them. */
export async function readErrorBody(response: Response): Promise<{ serverMessage?: string; apiCode?: string }> {
  const body = await response.json().catch(() => null)
  const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined)
  return { serverMessage: text(body?.error), apiCode: text(body?.code) }
}

/** The error of a failed response: `hookError()` with its status and what the body says. */
export async function requestError(code: HookErrorCode, message: string, response: Response) {
  return hookError(code, message, { status: response.status, ...(await readErrorBody(response)) })
}
