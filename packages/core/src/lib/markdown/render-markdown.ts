/**
 * Markdown to HTML for user content such as a blog post (#725), with the remark pipeline the docs already use.
 *
 * Raw HTML written inside the markdown is dropped unless `allowHtml` is asked for (then the caller sanitizes), links, images, tables and code render, and
 * the result still goes through `sanitizeBlockHtml` where it is shown. Headings: if the text has a top-level heading, all
 * levels move down one so the page keeps a single `<h1>` (the title), and each heading gets a stable `id`.
 */
import { remark } from 'remark'
import remarkGfm from 'remark-gfm'
import remarkRehype from 'remark-rehype'
import rehypeStringify from 'rehype-stringify'

/** `Hello, World!` -> `hello-world`; accents are folded, so a Spanish heading keeps readable anchors. */
export function slugifyHeading(text: string): string {
  return text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '')
}

/**
 * Lowers every heading one level when there is an `<h1>` (an `<h6>` stays `<h6>`) and adds an `id` to the ones without,
 * unique within the document. Works on the HTML string, so it serves markdown output and editor HTML alike.
 */
export function normalizeHeadings(html: string): string {
  const heading = /<h([1-6])(\s[^>]*)?>([\s\S]*?)<\/h\1>/gi
  const shift = /<h1[\s>]/i.test(html) ? 1 : 0
  const used = new Map<string, number>()
  return html.replace(heading, (_, level: string, attrs = '', inner: string) => {
    const n = Math.min(6, Number(level) + shift)
    let id = ''
    if (!/\sid\s*=/i.test(attrs)) {
      const base = slugifyHeading(inner.replace(/<[^>]*>/g, ' ').replace(/&[a-z]+;|&#\d+;/gi, ' ')) || 'section'
      const seen = used.get(base) ?? 0
      used.set(base, seen + 1)
      id = ` id="${seen ? `${base}-${seen}` : base}"`
    }
    return `<h${n}${id}${attrs}>${inner}</h${n}>`
  })
}

export interface MarkdownToHtmlOptions {
  /**
   * Let raw HTML written inside the markdown through (`Intro<h2>Title</h2>`, an `<img>`), as the editor's own saved HTML
   * has it. Off by default: the HTML is dropped. When on, the result is NOT safe: the caller must sanitize it
   * (`sanitizeBlockHtml`) before it is shown.
   */
  allowHtml?: boolean
}

export async function markdownToHtml(markdown: string, { allowHtml = false }: MarkdownToHtmlOptions = {}): Promise<string> {
  const file = await remark().use(remarkGfm).use(remarkRehype, { allowDangerousHtml: allowHtml }).use(rehypeStringify, { allowDangerousHtml: allowHtml }).process(markdown)
  return normalizeHeadings(String(file))
}
