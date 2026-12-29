import { generateEntitySchemas } from '@/core/lib/entities/schema-generator'
import type { EntityConfig } from '@/core/lib/entities/types'

const field = (name: string, type: string, extra: object = {}) => ({ name, type, required: false, display: { label: name }, api: {}, ...extra })
const { create, update } = generateEntitySchemas({
  slug: 'things',
  names: { singular: 'thing', plural: 'Things' },
  fields: [
    field('title', 'text', { required: true }),
    field('done', 'boolean', { defaultValue: false }),
    field('people', 'relation-multi'),
    field('users', 'user'),
  ],
} as unknown as EntityConfig)

describe('an update holds only the fields that were sent', () => {
  it('leaves out the defaults that a create fills in', () => {
    expect(create.parse({ title: 'a' })).toMatchObject({ title: 'a', done: false })
    expect(update.parse({ title: 'a' })).toEqual({ title: 'a' })
    expect(update.parse({ done: true, id: 'fetched', createdAt: 'fetched' })).toEqual({ done: true })
    expect(update.parse({})).toEqual({})
  })

  it('still answers the errors of each field, with its path and message', () => {
    const partial = generateEntitySchemas({ slug: 'x', fields: [field('title', 'text', { required: true, display: { label: 'Title' } })] } as unknown as EntityConfig)
    const issues = (payload: unknown) => partial.update.safeParse(payload).error?.issues.map(({ code, path, message }) => ({ code, path, message }))
    const created = (payload: unknown) => partial.create.safeParse(payload).error?.issues.map(({ code, path, message }) => ({ code, path, message }))
    expect(issues({ title: '' })).toEqual(created({ title: '' }))
    expect(issues({ title: 'a', typo: 1 })).toEqual(created({ title: 'a', typo: 1 }))
    expect(issues([])).toEqual(created([]))
    expect(issues(null)?.length).toBe(1)
  })
})
