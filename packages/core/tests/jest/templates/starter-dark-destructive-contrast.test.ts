/**
 * With defaultMode 'system' the public pages follow a dark device, so the `.dark` tokens of the
 * starter are seen by visitors (/verify-email, /reset-password, /accept-invite show errors in
 * `text-destructive`). The error text must read on the dark background (4.5:1), and the
 * destructive button (`bg-destructive text-destructive-foreground`) keeps its own contrast.
 */
import { readFileSync } from 'fs'
import { join } from 'path'

const css = readFileSync(join(__dirname, '../../../templates/projects/starter/styles/globals.css'), 'utf8')
const dark = css.slice(css.indexOf('.dark {'), css.indexOf('@theme'))

function token(block: string, name: string): [number, number, number] {
  const match = new RegExp(`--${name}:\\s*oklch\\(([\\d.]+)\\s+([\\d.]+)\\s+([\\d.]+)\\)`).exec(block)
  if (!match) throw new Error(`--${name} is not an oklch() value`)
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

function luminance([L, C, h]: [number, number, number]): number {
  const a = C * Math.cos(h * Math.PI / 180)
  const b = C * Math.sin(h * Math.PI / 180)
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
  const [r, g, bl] = rgb.map(c => Math.min(1, Math.max(0, c)))
  return 0.2126 * r + 0.7152 * g + 0.0722 * bl
}

const contrast = (x: [number, number, number], y: [number, number, number]) => {
  const [hi, lo] = [luminance(x), luminance(y)].sort((p, q) => q - p)
  return (hi + 0.05) / (lo + 0.05)
}

describe('starter .dark destructive tokens', () => {
  it('error text reads on the dark background and card', () => {
    expect(contrast(token(dark, 'destructive'), token(dark, 'background'))).toBeGreaterThanOrEqual(4.5)
    expect(contrast(token(dark, 'destructive'), token(dark, 'card'))).toBeGreaterThanOrEqual(4.5)
  })

  it('the destructive button text reads on its background', () => {
    expect(contrast(token(dark, 'destructive-foreground'), token(dark, 'destructive'))).toBeGreaterThanOrEqual(4.5)
  })
})
