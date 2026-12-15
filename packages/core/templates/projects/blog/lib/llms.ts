/**
 * `/llms.txt` and `/llms-full.txt` (#725), for the assistants and answer engines that read a site as text. Pure: the posts
 * are read by `getLlmsPosts` (lib/public-posts.ts). Format of llmstxt.org: an H1 with the site name, a blockquote
 * summary, then H2 sections of links with a one-line note.
 */
import { isHtmlContent } from '@/lib/html-content'

export interface LlmsPostInput {
  title: string
  slug: string
  excerpt: string | null
  content: string
  publishedAt: Date | string | null
  createdAt: Date | string
  authorName: string | null
}

interface Options {
  name: string
  description: string
  posts: readonly LlmsPostInput[]
  /** `https://example.com`, no trailing slash */
  origin: string
  /** The Next basePath, or '' */
  basePath?: string
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()
const postUrl = ({ origin, basePath = '' }: Pick<Options, 'origin' | 'basePath'>, slug: string) => `${origin}${basePath}/posts/${encodeURIComponent(slug)}`
const day = (value: Date | string) => {
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10)
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' }

/** Real tags only (`<div>`, `</p>`, `<img src=..>`): an autolink such as `<https://x.test>` has none of these shapes. */
const TAG = /<\/?[a-z][a-z0-9-]*(?:\s[^>]*)?\/?>/gi

/** The editor's HTML as markdown (headings, links, lists, code, emphasis); the rest of the tags are dropped. */
function htmlToMarkdown(html: string): string {
  // ponytail: regex conversion of the editor's own markup; a library (turndown) if posts start to carry tables or nested lists
  return html
    .replace(/<pre[^>]*>\s*(?:<code[^>]*>)?([\s\S]*?)(?:<\/code>)?\s*<\/pre>/gi, (_, code: string) => `\n\n\`\`\`\n${code.replace(/<br\s*\/?>/gi, '\n').replace(TAG, '')}\n\`\`\`\n\n`)
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, n: string, text: string) => `\n\n${'#'.repeat(Number(n))} ${text.replace(TAG, '')}\n\n`)
    .replace(/<a\s[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_, href: string, text: string) => `[${text.replace(TAG, '')}](${href})`)
    .replace(/<img\s[^>]*?src="([^"]*)"[^>]*?(?:alt="([^"]*)")?[^>]*>/gi, (_, src: string, alt = '') => `![${alt}](${src})`)
    .replace(/<(strong|b)>([\s\S]*?)<\/\1>/gi, '**$2**')
    .replace(/<(em|i)>([\s\S]*?)<\/\1>/gi, '*$2*')
    .replace(/<code>([\s\S]*?)<\/code>/gi, '`$1`')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|ul|ol|blockquote|figure)>/gi, '\n\n')
    .replace(TAG, '')
    .replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, e => ENTITIES[e])
}

/**
 * Code the conversion must not touch: a closed fence (three or more backticks or tildes; the closing one at least as
 * long) and an inline span (a run of backticks closed by a run of the same length). Indented blocks and unclosed
 * fences are not recognised: their tags are converted like any other text.
 */
const CODE = /^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n {0,3}\1[`~]*[ \t]*$|(`+)(?!`)[\s\S]*?[^`]\2(?!`)/gm

function outsideCode(text: string, convert: (text: string) => string): string {
  let out = ''
  let last = 0
  for (const match of text.matchAll(CODE)) {
    out += convert(text.slice(last, match.index)) + match[0]
    last = match.index + match[0].length
  }
  return out + convert(text.slice(last))
}

/**
 * The text of a post as markdown. Editor HTML is converted. Markdown stays, but raw tags in it (the editor can save
 * `Intro<h2>Title</h2>` with a bare first line) are converted the same way outside code, so no raw HTML reaches the text.
 */
export function contentToMarkdown(content: string): string {
  const text = content.replace(/\r\n/g, '\n')
  const out = isHtmlContent(text)
    ? htmlToMarkdown(text)
    : outsideCode(text, htmlToMarkdown)
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

/** The index: the site, its summary and a link with a one-line description to each post. */
export function buildLlmsTxt({ name, description, posts, origin, basePath = '' }: Options): string {
  const lines = [`# ${oneLine(name)}`, '', `> ${oneLine(description)}`, '', '## Posts', '']
  for (const post of posts) {
    const note = oneLine(post.excerpt?.trim() || contentToMarkdown(post.content).replace(/^- /gm, '').replace(/[#*`>\[\]!]/g, '')).slice(0, 200)
    lines.push(`- [${oneLine(post.title).replace(/[\[\]]/g, '')}](${postUrl({ origin, basePath }, post.slug)})${note ? `: ${note}` : ''}`)
  }
  lines.push('', '## Optional', '', `- [Sitemap](${origin}${basePath}/sitemap.xml)`, `- [Full text of the posts](${origin}${basePath}/llms-full.txt)`, '')
  return lines.join('\n')
}

/** Every post's text, as markdown, one after the other. */
export function buildLlmsFullTxt({ name, description, posts, origin, basePath = '' }: Options): string {
  const sections = posts.map(post => {
    const date = day(post.publishedAt ?? post.createdAt)
    return [
      `# ${oneLine(post.title)}`,
      '',
      `URL: ${postUrl({ origin, basePath }, post.slug)}`,
      ...(date ? [`Published: ${date}`] : []),
      ...(post.authorName ? [`Author: ${oneLine(post.authorName)}`] : []),
      '',
      // the post's own headings sit under its title (a `#` comment inside a code fence is not a heading)
      outsideCode(contentToMarkdown(post.content), text => text.replace(/^#{1,5} /gm, m => `#${m}`)),
    ].join('\n')
  })
  return [`# ${oneLine(name)}`, '', `> ${oneLine(description)}`, '', ...sections.flatMap(section => [section, '', '---', ''])].join('\n')
}
