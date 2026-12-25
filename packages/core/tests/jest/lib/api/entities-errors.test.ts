/** @jest-environment jsdom */
/** #722 - the entity API client throws errors with a code the pages translate; the English text is what it was. */
import { beforeEach, describe, expect, jest, test } from '@jest/globals'

jest.mock('@/core/lib/entities/client-entity-meta', () => ({ getClientEntityApiPath: () => 'tasks', getClientEntityConfigs: () => ({}) }))

import { useTranslations } from 'next-intl'
import { hookErrorMessage } from '@/core/hooks/hook-error-message'
import { createEntityData, deleteEntityData, getEntityData, listEntityData, updateEntityData } from '@/core/lib/api/entities'

const answer = (status: number, body: unknown = {}) => { global.fetch = (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch }
const failure = (run: () => Promise<unknown>) => run().then(() => null, (error) => error as Error & { code?: string; status?: number })

describe('entity client errors', () => {
  beforeEach(() => answer(200))

  test.each([
    ['list 403', () => listEntityData('tasks'), 403, 'ENTITY_FORBIDDEN', 'You do not have the necessary permissions to perform this action.'],
    ['get 404', () => getEntityData('tasks', '1'), 404, 'ENTITY_ITEM_NOT_FOUND', 'The requested item was not found.'],
    ['create 401', () => createEntityData('tasks', {}), 401, 'ENTITY_UNAUTHORIZED', 'You do not have permission to create this item. Please sign in again.'],
    ['create 400', () => createEntityData('tasks', {}), 400, 'ENTITY_INVALID_DATA', 'The provided data is not valid. Please review the form.'],
    ['update 500', () => updateEntityData('tasks', '1', {}), 500, 'ENTITY_SERVER_ERROR', 'Internal server error. Please try again later.'],
    ['delete 404', () => deleteEntityData('tasks', '1'), 404, 'ENTITY_ITEM_NOT_FOUND', 'The item you are trying to delete was not found.'],
  ] as const)('%s', async (_name, run, status, code, message) => {
    answer(status)
    expect(await failure(run)).toMatchObject({ name: 'HookError', code, message, status })
  })

  test('a status with no text of its own shows the API message, or the generic failure', async () => {
    answer(409, { message: 'Title is taken' })
    expect(await failure(() => createEntityData('tasks', {}))).toMatchObject({ code: 'ENTITY_REQUEST_FAILED', message: 'Title is taken', serverMessage: 'Title is taken' })
    answer(409)
    expect(await failure(() => createEntityData('tasks', {}))).toMatchObject({ code: 'ENTITY_CREATE_FAILED', message: 'Failed to create tasks' })
  })

  // A create the plan refuses says why, instead of "Could not create the item"
  test.each([[429, 'QUOTA_EXCEEDED'], [403, 'FEATURE_NOT_IN_PLAN']])('a create refused by the plan (%s %s) shows its own text', async (status, code) => {
    answer(status, { error: 'Quota exceeded for tasks', code })
    const t = useTranslations('entities')
    const text = hookErrorMessage(await failure(() => createEntityData('tasks', {})), t as never)
    expect(text).toBe(t(`errors.${code}`))
    expect(text).toMatch(/Settings > Plans/)
  })

  // The API names the reason in `code`: the page shows the text the catalog has for it instead of "not valid"
  test('a name or title with HTML shows its own text', async () => {
    answer(400, { error: "Field 'title' must not contain HTML markup", code: 'INVALID_FIELD_VALUE' })
    const t = useTranslations('entities')
    for (const run of [() => createEntityData('tasks', {}), () => updateEntityData('tasks', '1', {})]) {
      expect(hookErrorMessage(await failure(run), t as never)).toBe(t('errors.INVALID_FIELD_VALUE'))
    }
  })
})
