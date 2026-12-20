/**
 * Every `sel('...')` path used by the core components and routes exists in the core selectors (#504, #638, #640, #651):
 * an undeclared path gets no data-cy and logs "Invalid selector path" in the browser. A path with a `${variable}` is
 * checked once for each value the variable can take (VALUES): a variable that is not listed fails the test, so a new
 * dynamic path has to say what it can be.
 */
import { describe, test, expect } from '@jest/globals'
import { readdirSync, readFileSync, statSync } from 'fs'
import { join } from 'path'
import { CORE_SELECTORS, getNestedValue } from '@/core/lib/selectors'
import { SOCIAL_LOGIN_METHODS } from '@/core/lib/auth/auth-methods'

const SRC = join(__dirname, '../../../../src')
const ROOTS = [join(SRC, 'components'), join(SRC, 'routes')]

/** The values of each `${variable}` of a `sel()` path: the providers of the login and signup forms, the superadmin lists, the nav items. */
const VALUES: Record<string, string[]> = {
  provider: [...SOCIAL_LOGIN_METHODS],
  context: ['users', 'teams', 'subscriptions'],
  'item.selectorKey': ['dashboard', 'users', 'teams', 'teamRoles', 'docs', 'subscriptions', 'analytics', 'config'],
}

/** The paths a template path stands for, or the variable that has no values. */
function expand(path: string): string[] | { unknown: string } {
  const variable = path.match(/\$\{([^}]+)\}/)
  if (!variable) return [path]
  const values = VALUES[variable[1]]
  if (!values) return { unknown: variable[1] }
  const rest = values.map(value => path.replace(variable[0], value)).map(expand)
  return rest.find((item): item is { unknown: string } => !Array.isArray(item)) ?? (rest as string[][]).flat()
}

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(name) ? [p] : []
  })
}

describe('core selector paths (#504, #638, #640)', () => {
  test('every sel() path used by the components and routes is declared', () => {
    const missing: string[] = []
    for (const file of ROOTS.flatMap(files)) {
      const src = readFileSync(file, 'utf8')
      for (const m of src.matchAll(/\bsel\(\s*(['"`])([^'"`]+)\1/g)) {
        const paths = expand(m[2])
        if (!Array.isArray(paths)) {
          missing.push(`${file.slice(SRC.length + 1)}: ${m[2]} (no values listed for \${${paths.unknown}})`)
          continue
        }
        for (const path of paths) {
          if (typeof getNestedValue(CORE_SELECTORS as unknown as Record<string, unknown>, path) !== 'string') {
            missing.push(`${file.slice(SRC.length + 1)}: ${path}`)
          }
        }
      }
    }
    expect(missing).toEqual([])
  })
})
