/**
 * What the posts list sends to the entity API for publish, unpublish and delete, one post at a time, for a single post
 * or for a selection (bulk actions).
 *
 * The API has no batch endpoint: a selection is sent as one request per post, in order, and every outcome is kept, so the
 * list can say how many posts changed and why the others did not. A post that fails does not stop the rest.
 * Whether the user may do an action is decided by the API (`posts.publish`, `posts.delete`); the list reads the same
 * permissions to hide what would be refused.
 */

export type PostAction = 'publish' | 'unpublish' | 'delete'

export interface ActionPost {
  id: string
  status: string
  publishedAt: string | null
}

export interface BulkOutcome {
  /** ids the API accepted */
  done: string[]
  /** ids it refused, with the message it answered */
  failed: { id: string; error: string }[]
}

/**
 * The publication date of a post that is published now: the date it already has when that has come (a post that was
 * unpublished and published again keeps it), else now. A post scheduled for later is published now, not at its date.
 */
export function publishedAtFor(post: Pick<ActionPost, 'publishedAt'>, now: Date = new Date()): string {
  const current = post.publishedAt ? new Date(post.publishedAt) : null
  return current && !Number.isNaN(current.getTime()) && current <= now ? current.toISOString() : now.toISOString()
}

/** The posts of a selection an action changes: publish skips what is published, unpublish what is not. */
export function postsFor<T extends ActionPost>(action: PostAction, posts: T[]): T[] {
  if (action === 'publish') return posts.filter(post => post.status !== 'published')
  if (action === 'unpublish') return posts.filter(post => post.status === 'published')
  return posts
}

/** The request of an action on one post: a draft has no publication date, a published post has one. */
export function requestFor(action: PostAction, post: ActionPost): { method: 'PATCH' | 'DELETE'; body?: string } {
  if (action === 'delete') return { method: 'DELETE' }
  const body = action === 'publish' ? { status: 'published', publishedAt: publishedAtFor(post) } : { status: 'draft', publishedAt: null }
  return { method: 'PATCH', body: JSON.stringify(body) }
}

async function errorOf(response: Response): Promise<string> {
  try {
    const result = await response.json()
    const message = result?.error ?? result?.message
    if (typeof message === 'string' && message) return message
  } catch {
    // an answer that is not JSON has no message of its own
  }
  return `${response.status} ${response.statusText}`.trim()
}

/** Sends an action for each post, one after the other, and reports which were accepted and which were not. */
export async function runPostAction(
  action: PostAction,
  posts: ActionPost[],
  send: (post: ActionPost, request: { method: 'PATCH' | 'DELETE'; body?: string }) => Promise<Response>,
): Promise<BulkOutcome> {
  const outcome: BulkOutcome = { done: [], failed: [] }
  for (const post of posts) {
    try {
      const response = await send(post, requestFor(action, post))
      if (response.ok) outcome.done.push(post.id)
      else outcome.failed.push({ id: post.id, error: await errorOf(response) })
    } catch (error) {
      outcome.failed.push({ id: post.id, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return outcome
}
