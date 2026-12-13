/**
 * The publication date of a post that is published now: the date it already has when that has come (a post that was
 * unpublished and published again keeps it, so its slug stays frozen), else now. A post scheduled for later is published
 * now, not at its date. Its own file so the edit page, which needs only this, does not load the bulk-action code.
 */
export function publishedAtFor(post: { publishedAt: string | null }, now: Date = new Date()): string {
  const current = post.publishedAt ? new Date(post.publishedAt) : null
  return current && !Number.isNaN(current.getTime()) && current <= now ? current.toISOString() : now.toISOString()
}
