/**
 * The description of a docs page that has none in its frontmatter: its first paragraph as plain text, cut near 160
 * characters at a word. It is read from the tree the page's markdown is parsed into anyway, so a page costs no extra read.
 */
interface MdNode {
  type: string
  value?: string
  children?: MdNode[]
}

export const SUMMARY_LENGTH = 160

const plain = (node: MdNode): string => {
  if (node.type === 'text' || node.type === 'inlineCode') return node.value ?? ''
  if (node.type === 'break') return ' '
  // inline HTML, images and footnote marks say nothing in a sentence
  if (node.type === 'html' || node.type === 'image' || node.type === 'imageReference' || node.type === 'footnoteReference') return ''
  return (node.children ?? []).map(plain).join('')
}

/** `text` on one line, cut at the last space before `max` with an ellipsis when it is longer. */
export function summarize(text: string, max = SUMMARY_LENGTH): string {
  const line = text.replace(/\s+/g, ' ').trim()
  if (line.length <= max) return line
  const space = line.lastIndexOf(' ', max)
  // a first word longer than the limit is cut where it stands
  // (by code points, so a character outside the BMP is not split in two)
  const cut = space > max / 2 ? line.slice(0, space) : Array.from(line).slice(0, max).join('')
  return `${cut.replace(/[\s,;:.\-–—(]+$/, '')}…`
}

/** remark plugin: puts the summary of the first paragraph that has text in `file.data.summary`. */
export function remarkFirstParagraph() {
  return (tree: MdNode, file: { data: Record<string, unknown> }): void => {
    for (const node of tree.children ?? []) {
      if (node.type !== 'paragraph') continue
      const text = summarize(plain(node))
      if (text) {
        file.data.summary = text
        return
      }
    }
  }
}
