/**
 * Documentation Parser Utility
 *
 * Parses markdown files with gray-matter frontmatter and converts to HTML
 * using remark. Provides utilities for extracting metadata from file names.
 */

import fs from 'fs'
import matter from 'gray-matter'
import { remark } from 'remark'
import remarkGfm from 'remark-gfm'
import remarkRehype from 'remark-rehype'
import rehypeShiki from '@shikijs/rehype'
import rehypeStringify from 'rehype-stringify'
import { remarkMermaid } from './remark-mermaid'
import { remarkDocLinks } from './remark-doc-links'
import { rehypeHeadingIds } from './heading-ids'
import { remarkFirstParagraph } from './summary'
import { resolveDocTitle } from './utils'

// Re-export utility functions
export {
  extractOrderFromFilename,
  cleanFilename,
  slugToTitle,
  resolveDocTitle
} from './utils'

/**
 * github-dark writes a code comment as #6A737D on the block's #24292e, a contrast of 3.05:1. #8B949E is 4.77:1 (WCAG AA
 * asks 4.5:1 for text this size).
 */
const CODE_COLOR_REPLACEMENTS = { '#6a737d': '#8b949e' }

/**
 * Metadata extracted from frontmatter
 */
export interface DocMetadata {
  title: string
  description?: string
  /** A picture for `og:image` and `twitter:image`: an absolute URL, or a path of this app (`/docs/cover.png`). None by default. */
  image?: string
  order?: number
  public?: boolean
}

/**
 * Parsed documentation page
 */
export interface DocPage {
  slug: string
  title: string
  content: string
  metadata: DocMetadata
  path: string
  source: 'public' | 'superadmin'
}

/**
 * Documentation section (folder)
 */
export interface DocSection {
  title: string
  slug: string
  order: number
  pages: DocPage[]
  children?: DocSection[]
}

/**
 * Parse a markdown file with frontmatter and convert to HTML
 *
 * @param filePath - Absolute path to markdown file
 * @returns Parsed metadata, raw content, HTML, and the plain-text first paragraph (`summary`, empty when there is none)
 */
export async function parseMarkdownFile(filePath: string): Promise<{
  metadata: DocMetadata
  content: string
  html: string
  summary: string
}> {
  const fileContent = fs.readFileSync(filePath, 'utf-8')
  const { data, content: rawContent } = matter(fileContent)
  const { title, content } = resolveDocTitle(data.title, rawContent, filePath)

  const processedContent = await remark()
    .use(remarkGfm) // GitHub Flavored Markdown (tables, strikethrough, etc.)
    .use(remarkDocLinks, filePath) // Route this page's own relative .md links to their served path
    .use(remarkFirstParagraph) // The description of a page whose frontmatter has none
    .use(remarkMermaid) // Route ```mermaid fences to a diagram marker (skip highlighting)
    .use(remarkRehype, { allowDangerousHtml: true }) // Convert to rehype AST
    .use(rehypeHeadingIds, title) // An id on every heading, so a #anchor link reaches its section
    .use(rehypeShiki, { theme: 'github-dark', colorReplacements: CODE_COLOR_REPLACEMENTS }) // Syntax highlighting
    .use(rehypeStringify, { allowDangerousHtml: true }) // Serialize to HTML
    .process(content)

  return {
    metadata: { ...data, title } as DocMetadata,
    content,
    html: processedContent.toString(),
    summary: typeof processedContent.data.summary === 'string' ? processedContent.data.summary : ''
  }
}
