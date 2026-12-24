/**
 * A request that never got an answer: the browser is offline, or the server cannot be reached (refused, DNS, cut).
 * `fetch` rejects with a `TypeError`, and in Chromium and WebKit a body cut half way rejects `response.json()` with
 * the same one (Firefox gives another text there, which shows as it is). The text is fixed by each browser (Chromium
 * "Failed to fetch", WebKit "Load failed", Firefox "NetworkError when attempting to fetch resource."), so it is read here, on purpose and anchored: a `TypeError` of the code itself ("Cannot read
 * properties of undefined", a malformed URL) never matches. If a browser changes its text the person sees the raw
 * message, as before. The texts shown (`permissions.offline`, `permissions.unreachable`, in the visitor's language) are
 * set by the query provider; without it `networkText()` is empty and the error shows as before.
 */
const texts = { offline: '', unreachable: '' }

export const setNetworkTexts = (offline: string, unreachable: string) => { Object.assign(texts, { offline, unreachable }) }

const NO_ANSWER = /^(Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.?)$/
const noAnswer = (error: unknown) => error instanceof TypeError && NO_ANSWER.test(error.message)

/**
 * The text for a request that got no answer (the error, or its `cause`: a hook that wraps the rejection keeps it
 * there), or `''` for any other error (an API error, a bug). Offline it says so; otherwise the server did not answer,
 * and a write may have reached it: the text does not say it was not saved.
 */
export const networkText = (error: unknown) =>
  noAnswer(error) || noAnswer((error as { cause?: unknown })?.cause) ? (globalThis.navigator?.onLine === false ? texts.offline : texts.unreachable) : ''
