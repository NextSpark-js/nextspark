/**
 * Reading side of `HookError` (#722), a module of its own: `hookError()` is on the routes whose hooks throw it, this
 * code only where an error is shown or the API's reply is read.
 */
import type { HookError } from './hook-error'

type Translator = {
  (key: string, values?: Record<string, string>): string
  has?: (key: string) => boolean
}

/**
 * The text to show for a failed hook call: the API's own message when it sent one, else the catalog text for the
 * code (`<prefix>.<CODE>`), else the English message of the error.
 */
export function hookErrorMessage(error: unknown, t: Translator, fallback = '', prefix = 'errors'): string {
  if (error instanceof Error && 'code' in error && error.name === 'HookError') {
    const { code, serverMessage, values } = error as HookError
    if (serverMessage) return serverMessage
    const key = `${prefix}.${code}`
    if (t.has?.(key)) return t(key, values)
    return error.message
  }
  return error instanceof Error && error.message ? error.message : fallback
}

/** `error.error` of a failed response body, when the API sent a string. */
export async function readServerMessage(response: Response): Promise<string | undefined> {
  const body = await response.json().catch(() => null)
  return body && typeof body.error === 'string' && body.error ? body.error : undefined
}
