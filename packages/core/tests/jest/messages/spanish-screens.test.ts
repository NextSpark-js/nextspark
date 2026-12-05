/**
 * #649: the team detail heads its member list with "Miembros" (it said "Equipos (1)"), the edit buttons of the team name
 * and description are named from the catalog (they said "Editar name"), the invitation page names the role in the
 * language of the page (it said "con el rol member"), and the root title is the project's name.
 */
import { describe, test, expect } from '@jest/globals'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const SRC = path.join(__dirname, '../../../src')
const read = (file: string) => readFileSync(path.join(SRC, file), 'utf8')
const catalog = (locale: string, name: string) => JSON.parse(read(`messages/${locale}/${name}.json`))

describe('the team detail', () => {
  test('heads the member list with the members, in en and es', () => {
    expect(catalog('en', 'teams').members.heading).toBe('Members ({count})')
    expect(catalog('es', 'teams').members.heading).toBe('Miembros ({count})')
    const list = read('components/teams/TeamMembersList.tsx')
    expect(list).toContain("t('members.heading', { count: members.length })")
    expect(list).not.toContain("t('entity.plural')")
  })

  test('names the edit buttons from the catalog', () => {
    const field = read('components/teams/InlineEditableField.tsx')
    expect(field).toContain("'editTeam.editName' : 'editTeam.editDescription'")
    expect(field).not.toContain('defaultValue: `Edit ${fieldType}`')
  })
})

describe('the invitation page', () => {
  test.each(['en', 'es'])('%s names the four roles', (locale) => {
    expect(Object.keys(catalog(locale, 'auth').acceptInvite.roles)).toEqual(['owner', 'admin', 'member', 'viewer'])
  })

  test('shows the role of the catalog, not its key', () => {
    const page = read('routes/(auth)/accept-invite/[token]/page.tsx')
    expect(page).not.toContain('roleName: invitationInfo.role')
    expect(page.match(/roleName: roleLabel/g)).toHaveLength(1) // the summary of the sign-in state: the manual accept state is gone (#674)
  })
})

test('the root title is the name of the project', () => {
  for (const file of ['routes/layout.tsx', 'routes/layout.ppr.tsx']) {
    const layout = read(file)
    expect(layout).toContain('title: APP_NAME,')
    expect(layout).not.toContain('"NextSpark App"')
  }
})
