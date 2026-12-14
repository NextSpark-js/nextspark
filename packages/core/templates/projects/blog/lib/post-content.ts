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

/**
 * Content the editor saved starts with a block tag (after any whitespace), and that is what makes it HTML. Markdown that
 * only mentions a tag (`<header>` in inline code, a `<p>` in a sentence) is still markdown.
 */
export const isHtmlContent = (content: string) => /^\s*<(p|h[1-6]|div|ul|ol|blockquote|pre|figure|table|section|article|hr)[\s>/]/i.test(content)

export async function renderPostContent(content: string): Promise<string> {
  'use cache'
  cacheLife({ stale: 300, revalidate: 3600, expire: 86400 })
  cacheTag('entity:posts')
  if (!content) return ''
  return isHtmlContent(content) ? normalizeHeadings(content) : markdownToHtml(content.replace(/\r\n/g, '\n'))
}
