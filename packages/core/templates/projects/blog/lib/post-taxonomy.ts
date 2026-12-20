/**
 * Tags and categories of a post, as the editor handles them. Tags are free text kept in the post's own `tags` column
 * (a JSON array of strings); the public tag page reads them back by the same text. Categories are the team's `categories`
 * entity, linked to a post through the `post_categories` table (`/api/posts/<id>/categories`).
 */
const MAX_TAGS = 10
const MAX_TAG_LENGTH = 40

/** "AI, Machine  Learning, ai" -> ["ai", "machine learning"]: lower case (a tag is one address), no empty or repeated ones, a bounded number. */
export function parseTags(text: string): string[] {
  const tags = text.split(',').map(tag => tag.trim().replace(/\s+/g, ' ').toLowerCase().slice(0, MAX_TAG_LENGTH)).filter(Boolean)
  return [...new Set(tags)].slice(0, MAX_TAGS)
}

export function tagsToText(tags: unknown): string {
  return Array.isArray(tags) ? tags.filter((tag): tag is string => typeof tag === 'string').join(', ') : ''
}

/** The same set of ids, in any order. */
export function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every(id => b.includes(id))
}

export interface CategoryOption {
  id: string
  name: string
}

const headersFor = (teamId: string | undefined): HeadersInit => ({ 'Content-Type': 'application/json', ...(teamId ? { 'x-team-id': teamId } : {}) })

/** The categories of the team (the `categories` entity). */
export async function fetchCategories(base: (path: string) => string, teamId: string | undefined): Promise<CategoryOption[]> {
  const response = await fetch(base('/api/v1/categories?limit=100'), { credentials: 'include', headers: headersFor(teamId) })
  if (!response.ok) throw new Error(String(response.status))
  const { data } = await response.json()
  return (Array.isArray(data) ? data : []).map((c: CategoryOption) => ({ id: c.id, name: c.name }))
}

/** The ids of the categories a post has. */
export async function fetchPostCategoryIds(base: (path: string) => string, teamId: string | undefined, postId: string): Promise<string[]> {
  const response = await fetch(base(`/api/posts/${postId}/categories`), { credentials: 'include', headers: headersFor(teamId) })
  if (!response.ok) throw new Error(String(response.status))
  return (await response.json()).data
}

/** Replaces the categories of a post; throws the API's message when it refuses. */
export async function savePostCategoryIds(base: (path: string) => string, teamId: string | undefined, postId: string, categoryIds: string[]): Promise<void> {
  const response = await fetch(base(`/api/posts/${postId}/categories`), { method: 'PUT', credentials: 'include', headers: headersFor(teamId), body: JSON.stringify({ categoryIds }) })
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || String(response.status))
}
