/**
 * The images of the body load lazily and decode off the main thread unless the author's markup says otherwise. Their size
 * is whatever the post stores (`width`/`height`, which the editor writes when it can read them). It runs on the sanitizer's
 * output, where the markup is normalized (values double-quoted, `"` and `>` escaped, no comments), so the pattern finds
 * exactly the real `<img>` tags and only ever adds two constants.
 */
export function lazyImages(html: string): string {
  return html.replace(/<img\b([^>]*?)(\/?)>/gi, (_tag, attrs: string, close: string) => {
    const add = ['loading="lazy"', 'decoding="async"'].filter(attr => !new RegExp(`\\s${attr.split('=')[0]}=`, 'i').test(attrs))
    return `<img${attrs.trimEnd()}${add.length ? ` ${add.join(' ')}` : ''}${close ? ' /' : ''}>`
  })
}
