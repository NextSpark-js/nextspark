import { customFieldsIssue, customFieldsOfSave, CUSTOM_FIELDS_MAX, CUSTOM_FIELD_KEY_MAX, CUSTOM_FIELD_VALUE_MAX } from '@/core/lib/entities/custom-fields'

// #614: the shape the server accepts for the `customFields` meta
const check = (customFields: unknown) => customFieldsIssue({ customFields })?.message ?? null

describe('customFieldsIssue', () => {
  test('accepts a list of text pairs, an empty list, null and a payload without the meta', () => {
    expect(check([{ key: 'author', value: 'Ana' }, { key: 'empty', value: '' }])).toBeNull()
    expect(check([])).toBeNull()
    expect(check(null)).toBeNull()
    expect(customFieldsIssue({ other: 1 })).toBeNull()
    expect(customFieldsIssue(undefined)).toBeNull()
  })

  test.each([
    ['not a list', { key: 'a', value: 'b' }],
    ['an entry that is not an object', ['text']],
    ['a value that is not text', [{ key: 'a', value: 1 }]],
    ['a key that is not text', [{ key: 1, value: 'a' }]],
    ['a missing value', [{ key: 'a' }]],
    ['an extra property', [{ key: 'a', value: 'b', extra: true }]],
    ['an empty key', [{ key: '', value: 'b' }]],
    ['a key with outer spaces', [{ key: ' a', value: 'b' }]],
    ['a long key', [{ key: 'k'.repeat(CUSTOM_FIELD_KEY_MAX + 1), value: 'b' }]],
    ['a long value', [{ key: 'a', value: 'v'.repeat(CUSTOM_FIELD_VALUE_MAX + 1) }]],
    ['NUL in a value', [{ key: 'a', value: 'x\0y' }]],
    ['a repeated key', [{ key: 'a', value: '1' }, { key: 'a', value: '2' }]],
    ['too many entries', Array.from({ length: CUSTOM_FIELDS_MAX + 1 }, (_, i) => ({ key: `k${i}`, value: '' }))],
  ])('refuses %s', (_label, value) => {
    expect(check(value)).toEqual(expect.any(String))
  })
})

describe('customFieldsOfSave', () => {
  test('takes the editor list from settings: rows without a key dropped, keys trimmed, values kept', () => {
    expect(customFieldsOfSave(undefined, { seo: {}, customFields: [{ key: ' color ', value: ' red ' }, { key: '  ', value: 'x' }, { key: '', value: '' }] }))
      .toEqual([{ key: 'color', value: ' red ' }])
    expect(customFieldsOfSave(undefined, { customFields: [] })).toEqual([])
  })

  test('the meta of the payload wins over settings; null clears them, no list and no settings are nothing to write', () => {
    expect(customFieldsOfSave({ customFields: [{ key: 'a', value: 'b' }] }, { customFields: [] })).toEqual([{ key: 'a', value: 'b' }])
    expect(customFieldsOfSave({ customFields: null }, { customFields: [{ key: 'a', value: 'b' }] })).toEqual([]) // null clears them (#653)
    expect(customFieldsOfSave(undefined, { seo: {} })).toBeUndefined()
    expect(customFieldsOfSave(undefined, undefined)).toBeUndefined()
    expect(customFieldsOfSave(undefined, 'text')).toBeUndefined()
  })

  test('leaves malformed entries for the check to refuse', () => {
    const list = customFieldsOfSave(undefined, { customFields: [{ key: 1, value: 'a' }, null] })
    expect(customFieldsIssue({ customFields: list })).not.toBeNull()
  })
})
