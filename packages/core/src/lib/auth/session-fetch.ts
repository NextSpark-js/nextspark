/**
 * The app-open renewal of the session cookie (`refreshSessionCookie`, which bypasses the cookie cache) and the session
 * store's first read come a few hundred milliseconds apart on a dashboard load, and asked for the same thing twice (#655).
 * A plain `get-session` read that follows a bypassing one within SESSION_READ_REUSE_MS gets that answer instead of a
 * request. Any other call of the auth client (a sign-in, a sign-out, an update of the user) forgets it first, so a read
 * after one is always new, and an answer that failed is never reused.
 */
export const SESSION_READ_REUSE_MS = 10_000

let lastBypass: { response: Promise<Response>; at: number } | null = null

export const sessionFetch: typeof fetch = (input, init) => {
  const url = String(input instanceof Request ? input.url : input)
  if ((init?.method ?? 'GET') !== 'GET') {
    lastBypass = null
    return fetch(input, init)
  }
  if (!/\/get-session(\?|$)/.test(url)) return fetch(input, init)
  if (!url.includes('disableCookieCache=true')) {
    return lastBypass && Date.now() - lastBypass.at < SESSION_READ_REUSE_MS
      ? lastBypass.response.then(response => response.clone())
      : fetch(input, init)
  }
  const read = { response: fetch(input, init), at: Date.now() }
  lastBypass = read
  const forget = () => { if (lastBypass === read) lastBypass = null }
  read.response.then(response => { if (!response.ok) forget() }, forget)
  return read.response.then(response => response.clone())
}
