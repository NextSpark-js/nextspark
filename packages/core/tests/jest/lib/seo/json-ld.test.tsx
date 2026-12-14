/**
 * @jest-environment node
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { JsonLd, serializeJsonLd } from '../../../../src/lib/seo/json-ld'

describe('JsonLd (#725)', () => {
  const data = { '@context': 'https://schema.org', '@type': 'BlogPosting', headline: '</script><script>globalThis.pwned=1</script> & \u2028 ok' }

  it('never writes a character that could close the script, and the JSON still parses to the same data', () => {
    const out = serializeJsonLd(data)
    expect(out).not.toMatch(/[<>&\u2028\u2029]/)
    expect(JSON.parse(out)).toEqual(data)
  })

  it('renders one ld+json script element', () => {
    const html = renderToStaticMarkup(<JsonLd data={data} />)
    expect(html.startsWith('<script type="application/ld+json">')).toBe(true)
    expect(html.match(/<\/script>/g)).toHaveLength(1)
  })
})
