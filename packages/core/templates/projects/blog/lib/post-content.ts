/**
 * The body of a post as HTML (#725). HTML (what the editor saves) is used as it is; anything else is markdown, rendered
 * with core's remark pipeline (links, images, tables, code, lists). Either way the page keeps a single `<h1>` (the post's
 * title: a top-level heading in the content moves every heading down one level) and each heading has an `id`.
 * The editor can save a first line as bare text (`Intro<h2>Title</h2>`), so markdown lets the raw HTML in it through
 * (`allowHtml`). The caller MUST sanitize the result (the post page does, `sanitizeBlockHtml`).
 *
 * Cached by content: rendering markdown is CPU work a visit should not repeat. Same lifetime and tag as the post reads.
 */
import { cacheLife, cacheTag } from 'next/cache'
import { markdownToHtml, normalizeHeadings } from '@nextsparkjs/core/lib/markdown/render-markdown'
import { isHtmlContent } from '@/lib/html-content'

export async function renderPostContent(content: string): Promise<string> {
  'use cache'
  cacheLife({ stale: 300, revalidate: 3600, expire: 86400 })
  cacheTag('entity:posts')
  if (!content) return ''
  return isHtmlContent(content) ? normalizeHeadings(content) : markdownToHtml(content.replace(/\r\n/g, '\n'), { allowHtml: true })
}
