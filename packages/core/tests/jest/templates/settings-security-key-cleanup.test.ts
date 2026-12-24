/**
 * #732: the API key that `settings-security.cy.ts` creates is deleted before the test asserts anything about the requests
 * made with it, so a failed assertion cannot leave an active key in the test database. The starter's copy and the
 * repository app's copy are the same file.
 */
import fs from 'node:fs'
import path from 'node:path'

const file = 'tests/cypress/e2e/_utils/selectors/settings-security.cy.ts'
const copies = [path.resolve(__dirname, '../../../templates/projects/starter', file), path.resolve(__dirname, '../../../../../apps/dev', file)]

describe('settings-security.cy.ts API key cleanup (#732)', () => {
  test('the two copies are identical', () => {
    expect(fs.readFileSync(copies[1], 'utf8')).toBe(fs.readFileSync(copies[0], 'utf8'))
  })

  test.each(copies)('no assertion runs between the creation of the key and its deletion: %s', copy => {
    const source = fs.readFileSync(copy, 'utf8')
    const created = source.indexOf("url: '/api/v1/api-keys', body")
    const deleted = source.indexOf("method: 'DELETE', url: `/api/v1/api-keys/")
    expect(created).toBeGreaterThan(0)
    expect(deleted).toBeGreaterThan(created)
    expect(source.slice(created, deleted)).not.toMatch(/\.should\(|expect\(/)
  })
})
