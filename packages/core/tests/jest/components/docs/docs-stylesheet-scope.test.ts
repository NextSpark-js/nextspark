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
    expect(css).toMatch(/\.docs-content h2 \{/)
  })

  test('the subpath is still exported, so a project that imports it from globals.css keeps working', () => {
    const exportsMap = JSON.parse(read('package.json')).exports
    expect(exportsMap['./styles/docs.css']).toBe('./styles/docs.css')
  })
})
