/**
 * JSON-LD for a page (#725): a server-rendered `<script type="application/ld+json">`.
 *
 * The data usually holds text an author wrote (a title, a bio), so it is serialized with every character that could end
 * the script element or the line (`<`, `>`, `&`, U+2028, U+2029) written as a `\uXXXX` escape: the JSON means the same
 * and `</script>` can never appear in it.
 */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/[<>&\u2028\u2029]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
}

export function JsonLd({ data }: { data: Record<string, unknown> }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }} />
}
