/**
 * The publication date of a post. A published post is public from its date on: a date that has not come keeps it
 * hidden (the core rule: `status = 'published'` and `publishedAt <= now`), which is how a post is scheduled. Dates
 * travel and are stored as UTC instants; the editor shows them in the local time zone. Its own file so the pages
 * that need only this do not load the bulk-action code.
 */

/** The date a post is published with: the one it has (past: a republished post keeps it so its slug stays frozen; future: it stays scheduled), else now. */
export function publishedAtFor(post: { publishedAt: string | null }, now: Date = new Date()): string {
  const current = post.publishedAt ? new Date(post.publishedAt) : null
  return current && !Number.isNaN(current.getTime()) ? current.toISOString() : now.toISOString()
}

/** The status to show: a published post whose date has not come is "scheduled" (a date equal to now is already public). */
export function displayStatus(post: { status: string; publishedAt: string | null }, now: Date = new Date()): string {
  return post.status === 'published' && post.publishedAt && new Date(post.publishedAt) > now ? 'scheduled' : post.status
}

/** An ISO instant as the value of an `<input type="datetime-local">`: local time, no zone ("2030-01-15T10:00"). */
export function toLocalInput(iso: string | null): string {
  const date = iso ? new Date(iso) : null
  if (!date || Number.isNaN(date.getTime())) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}T${p(date.getHours())}:${p(date.getMinutes())}`
}

/** The value of an `<input type="datetime-local">` (local time) as a UTC ISO instant; empty or invalid is null. */
export function fromLocalInput(value: string): string | null {
  const date = value ? new Date(value) : null // no zone in the string: read as local time
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : null
}

/** "Jan 15, 2030, 10:00 AM": a date and time in the language of the interface and the local time zone. */
export function formatScheduled(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))
}
