/**
 * @jest-environment jsdom
 *
 * #659: the schemas ask for `validation.<key>` of the translator they receive, so the hook has to give them one over
 * the whole catalog; a translator already scoped to `validation` looked up `validation.validation.<key>`.
 */
import { describe, test, expect, jest } from '@jest/globals'
import { renderHook } from '@testing-library/react'
import validation from '@/core/messages/en/validation.json'

const MISSING = '[missing]'

// next-intl's lookup: the key is read under the namespace of the translator, in the catalog the route groups send
// to the browser ({ validation: ... }); a key that is not there gives the fallback
jest.mock('next-intl', () => ({
  useTranslations: (namespace?: string) => (key: string) => {
    const found = [namespace, key].filter(Boolean).join('.').split('.').reduce<unknown>(
      (node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), { validation })
    return typeof found === 'string' ? found : '[missing]'
  },
}))

import { useValidationSchemas } from '@/core/hooks/useValidationSchemas'

const messages = (schema: { safeParse: (value: unknown) => { success: boolean; error?: { issues: { message: string }[] } } }, value: unknown) =>
  schema.safeParse(value).error?.issues.map(issue => issue.message) ?? []

describe('useValidationSchemas', () => {
  test('the schemas report the texts of the validation catalog', () => {
    const { result } = renderHook(() => useValidationSchemas())
    expect(messages(result.current.login, { email: 'nope', password: '' })).toEqual([validation.email.invalid, validation.password.required])
    expect(messages(result.current.signup, { firstName: 'A', lastName: 'B', email: 'x', password: 'abc', confirmPassword: 'abd' })).toEqual(
      expect.arrayContaining([validation.firstName.min, validation.lastName.min, validation.email.invalid, validation.password.min]),
    )
  })

  test('no message of any schema is a missing key', () => {
    const { result } = renderHook(() => useValidationSchemas())
    const empty = { email: '', password: '', currentPassword: '', newPassword: '', confirmPassword: '', firstName: '', lastName: '', language: '', title: 'x'.repeat(600), description: 'x'.repeat(600) }
    const all = Object.values(result.current).flatMap(schema => messages(schema as never, empty))
    expect(all.length).toBeGreaterThan(10)
    expect(all).not.toContain(MISSING)
  })
})
