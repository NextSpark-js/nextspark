/**
 * What a docs page tells search engines and link previews, from its frontmatter and its text. Both docs pages (the ISR one and the
 * Cache Components one) call these, so they cannot disagree.
 */

/** The frontmatter `description`, else the page's first paragraph (`summary`), else `fallback`. A value that is not text is ignored. */
export function docDescription(metadata: { description?: unknown }, summary: string, fallback: string): string {
  const own = typeof metadata.description === 'string' ? metadata.description.trim() : ''
  return own || summary || fallback
}

/** The frontmatter `image` for `pageMetadata` (`og:image`, `twitter:image`), or undefined when it is missing, empty or not text. */
export function docImage(metadata: { image?: unknown }): string | undefined {
  return typeof metadata.image === 'string' && metadata.image.trim() ? metadata.image.trim() : undefined
}
