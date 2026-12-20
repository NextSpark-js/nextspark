/**
 * The `id` of a docs heading, so a `#anchor` link reaches its section. The algorithm is GitHub's: lower case, no
 * punctuation (underscores and hyphens stay), each space a hyphen, and a heading that repeats gets `-1`, `-2`. The test
 * of the core docs' own anchors (tests/node/docs-core-links.test.ts) calls `slugifyHeading` too, so there is one.
 *
 * Combining marks stay (`é` written as `e` + U+0301 keeps its accent, `हिन्दी` keeps its vowel signs), as in GitHub. The ids are not
 * prefixed, so a heading called `Main content` takes the id `main-content` that a project's own element may already have.
 */

export function slugifyHeading(text: string): string {
  return text.trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '').replace(/\s/g, '-')
}

/**
 * Slugs for the headings of one page, in order: the second `Setup` is `setup-1` (a `setup-1` written by hand does not collide).
 * A heading with no text (`## ***`) is called `section`.
 */
export function createHeadingSlugger(): (text: string) => string {
  const used = new Map<string, number>()
  return text => {
    const base = slugifyHeading(text) || 'section'
    let slug = base
    while (used.has(slug)) {
      used.set(base, (used.get(base) ?? 0) + 1)
      slug = `${base}-${used.get(base)}`
    }
    used.set(slug, 0)
    return slug
  }
}

/** The id of the page's own `<h1>` (its title): the first slug of the page, the one `rehypeHeadingIds(title)` reserves. */
export const titleHeadingId = (title: string): string => createHeadingSlugger()(title)

interface HastNode {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

const textOf = (node: HastNode): string => (node.type === 'text' ? node.value ?? '' : (node.children ?? []).map(textOf).join(''))

/**
 * rehype plugin: gives every `h1`-`h6` without an `id` the slug of its text. Runs before the highlighter, on the page's whole tree.
 * `title` is the page's own `<h1>` (the page renders it outside this tree): it takes its slug first, so a `## Setup` under a page
 * titled `Setup` is `setup-1`, as on GitHub.
 */
export function rehypeHeadingIds(title?: string) {
  return (tree: HastNode): void => {
    const slug = createHeadingSlugger()
    if (title) slug(title)
    const visit = (node: HastNode): void => {
      if (node.type === 'element' && node.tagName && /^h[1-6]$/.test(node.tagName)) {
        const properties = (node.properties ??= {})
        if (!properties.id) properties.id = slug(textOf(node))
      }
      node.children?.forEach(visit)
    }
    visit(tree)
  }
}
