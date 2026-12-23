/**
 * The stylesheet of the docs pages (`styles/docs.css`) is loaded by the pages that render them, not by every route:
 * the project's globals.css used to import it, which put its rules in the CSS of `/`, `/login` and `/dashboard`.
 * It is plain CSS (no Tailwind directive), so it works from a JavaScript import in any project, and the templates no
 * longer import it. The subpath stays: a project created before keeps its line in globals.css, and it still works.
 */
import { describe, test, expect } from '@jest/globals'
import fs from 'node:fs'
import path from 'node:path'

const core = path.resolve(__dirname, '../../../..')
const repo = path.resolve(core, '../..')
const read = (file: string) => fs.readFileSync(path.join(core, file), 'utf8')
const SPECIFIER = "import '@nextsparkjs/core/styles/docs.css'"

describe('docs stylesheet scope', () => {
  test('the docs layout and the docs content import it', () => {
    expect(read('src/routes/(public)/docs/layout.tsx')).toContain(SPECIFIER)
    expect(read('src/components/docs/docs-content.tsx')).toContain(SPECIFIER)
  })

  test('the starter, blog, crm and productivity globals.css and the one of apps/dev do not import it', () => {
    for (const template of ['starter', 'blog', 'crm', 'productivity']) {
      expect(read(`templates/projects/${template}/styles/globals.css`)).not.toMatch(/docs\.css/)
    }
    expect(fs.readFileSync(path.join(repo, 'apps/dev/styles/globals.css'), 'utf8')).not.toMatch(/docs\.css/)
  })

  test('it is plain CSS: no @apply, @reference or @import, so no project theme is needed to process it', () => {
    const css = read('styles/docs.css').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css).not.toMatch(/@(apply|reference|import|theme|tailwind|source|utility)\b/)
    expect(css).toMatch(/\.docs-content :where\(h2\) \{/)
  })

  test('the subpath is still exported, so a project that imports it from globals.css keeps working', () => {
    const exportsMap = JSON.parse(read('package.json')).exports
    expect(exportsMap['./styles/docs.css']).toBe('./styles/docs.css')
  })

  // What a project's own rules need, as it was when the file was imported at the top of globals.css (an equal specificity and a
  // later position now go to core, which is loaded after the project's stylesheet): a rule of the project on `.docs-content h2`
  // (0,1,1) wins over the rule of core on h2, one on `.docs-content code` (0,1,1) does not reach into `pre code`, and `main p`
  // (0,0,2) loses to both, as it did. So the element, not the class, is in :where(), and `pre code` keeps its (0,1,1).
  const withoutWhere = (css: string) => {
    let out = ''
    for (let i = 0; i < css.length; i++) {
      if (!css.startsWith(':where(', i)) {
        out += css[i]
        continue
      }
      let depth = 0
      for (i += ':where'.length; i < css.length; i++) {
        if (css[i] === '(') depth++
        if (css[i] === ')' && --depth === 0) break
      }
    }
    return out
  }
  type Spec = [number, number, number]
  const specificity = (selector: string): Spec => {
    let rest = selector
    let ids = 0
    let classes = 0
    let types = 0
    // :where() counts nothing; :is() and :not() count as one class here (their arguments are one class or attribute in this file)
    rest = withoutWhere(rest)
    rest = rest.replace(/:(is|not)\([^()]*\)/g, () => (classes++, ''))
    rest = rest.replace(/#[\w-]+/g, () => (ids++, '')).replace(/\.[\w-]+|\[[^\]]*\]|:[a-z-]+/g, () => (classes++, ''))
    rest.replace(/(^|[\s>+~])[a-z][a-z0-9]*/g, () => (types++, ''))
    return [ids, classes, types]
  }
  const below = (a: Spec, b: Spec) => a[0] < b[0] || (a[0] === b[0] && (a[1] < b[1] || (a[1] === b[1] && a[2] < b[2])))
  const selectorsOf = (css: string) =>
    [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(?:^|\})\s*([^{}@]+?)\s*\{/g)].flatMap(match => match[1].split(/,(?![^()]*\))/).map(item => item.trim()))

  test('the rules of core on an element lose to `.docs-content <element>` of the project, and `pre code` is not reached by `.docs-content code`', () => {
    const selectors = selectorsOf(read('styles/docs.css'))
    const project: Spec = [0, 1, 1]
    const own = selectors.filter(selector => selector.includes('.docs-content :where(') && !selector.includes('.mermaid') && !selector.includes('pre) code') && !selector.includes(':hover'))
    expect(own.length).toBeGreaterThanOrEqual(15)
    for (const selector of own) expect([selector, below(specificity(selector), project)]).toEqual([selector, true])
    const preCode = selectors.find(selector => selector.includes('pre) code'))
    expect(preCode).toBeDefined()
    expect(below(specificity(preCode!), project)).toBe(false)
    // and nothing in core is above what it was: no rule of the file reaches (0,3,2), the most the file had
    for (const selector of selectors) expect([selector, below(specificity(selector), [0, 3, 2])]).toEqual([selector, true])
    // `main p` of the project (0,0,2) loses to every rule of core on an element, as it did
    for (const selector of own) expect(below([0, 0, 2], specificity(selector))).toBe(true)
  })

  test('the rules are not in a layer, so they still beat the reset of Tailwind', () => {
    expect(read('styles/docs.css').replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/@layer\b/)
  })

  test('the radius falls back to --radius: a project on @theme inline has no --radius-lg variable', () => {
    const css = read('styles/docs.css')
    const uses = css.match(/var\(--radius-lg\b[^;]*;/g) ?? []
    expect(uses.length).toBeGreaterThan(0)
    for (const use of uses) expect(use).toMatch(/^var\(--radius-lg, var\(--radius, [^)]+\)\);$/)
  })
})
