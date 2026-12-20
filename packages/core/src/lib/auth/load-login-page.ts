import { withBasePath } from '../base-path'

/**
 * Leaves for the login page with a full page load, base path included. Sign-out and the dashboard guards use it.
 *
 * With Cache Components a client navigation out of the dashboard leaves it mounted, hidden, with its last render
 * ("signed out"); shown again after the next sign-in, its effects act on that and send the user back to /login. The
 * login page comes back as the form the last sign-in left. Loading the page drops the React tree, the session store
 * and the query cache together, whichever way the session ended (this tab's sign-out, another tab's, an expiry).
 *
 * Once per page load: a sign-out and a guard both reach this when the session drops (the hook once the session
 * store has caught up, the guard's effect on the drop itself), and each assign is a document request for /login.
 * The page is on its way out after the first call, so the next ones are the same departure.
 */
let leaving = false
export function loadLoginPage(): void {
  if (leaving) return
  leaving = true
  window.location.assign(withBasePath('/login'))
}

/**
 * Goes to a page of the app with a full page load, base path included, after a sign-in. A client navigation can answer
 * from the router's cache, which holds what the prefetches of the signed-out page got: a link to `/superadmin/users`
 * prefetched while the session was gone cached the redirect to the login page, and `router.push('/superadmin/users')`
 * after the sign-in landed there again (#624). The page load asks the server with the new session, and starts the
 * signed-in pages from a clean state.
 */
export function loadAppPage(path: string): void {
  window.location.assign(withBasePath(path))
}
