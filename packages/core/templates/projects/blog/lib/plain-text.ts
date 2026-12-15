/**
 * The text of the editor's HTML, for descriptions and feed summaries (#725): tags out, entities decoded once (the editor
 * saves `&amp;`, `&lt;`, `&nbsp;`), whitespace collapsed. The result is plain text: whoever prints it escapes it (React,
 * the JSON-LD element, the feed's escapeXml), so a decoded `<script>` stays text.
 */
const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' }

/** One pass, so `&amp;lt;` becomes `&lt;` and not `<`. */
export const decodeEntities = (text: string) => text.replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, e => ENTITIES[e])

export const plainText = (html: string) => decodeEntities(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()
