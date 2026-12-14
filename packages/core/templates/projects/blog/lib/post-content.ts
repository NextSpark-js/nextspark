/**
 * The body of a post as HTML (#725). HTML (what the editor saves) is used as it is; anything else is markdown, rendered
 * with core's remark pipeline (links, images, tables, code, lists). Either way the page keeps a single `<h1>` (the post's
 * title: a top-level heading in the content moves every heading down one level) and each heading has an `id`.
 * The caller sanitizes the result.
 *
 * Cached by content: rendering markdown is CPU work a visit should not repeat. Same lifetime and tag as the post reads.
 */
import { cacheLife, cacheTag } from 'next/cache'
import { markdownToHtml, normalizeHeadings } from '@nextsparkjs/core/lib/markdown/render-markdown'

/** Content the editor wrote (a block tag) is HTML; the sample posts and API-written text are markdown. */
export const isHtmlContent = (content: string) => content.includes('<h') || content.includes('<p>')

export async function renderPostContent(content: string): Promise<string> {
  'use cache'
  cacheLife({ stale: 300, revalidate: 3600, expire: 86400 })
  cacheTag('entity:posts')
  if (!content) return ''
  return isHtmlContent(content) ? normalizeHeadings(content) : markdownToHtml(content.replace(/\r\n/g, '\n'))
}
