/** @jest-environment jsdom */
/**
 * #722 - client hooks throw a typed HookError (code + status, English message kept) and the component that shows the
 * error translates it through the catalog of its own namespace.
 */
import { beforeEach, describe, expect, jest, test } from '@jest/globals'
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import esTeams from '../../../src/messages/es/teams.json'
import esEntities from '../../../src/messages/es/entities.json'
import enTeams from '../../../src/messages/en/teams.json'
import enEntities from '../../../src/messages/en/entities.json'

const mockFetch = jest.fn<(url: string, init?: RequestInit) => Promise<Response>>()
jest.mock('@/core/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' }, isLoading: false, signOut: jest.fn() }) }))
jest.mock('@/core/hooks/useTeam', () => ({ useTeam: () => ({ teamId: 't1' }) }))
jest.mock('@/core/contexts/TeamContext', () => ({ useOptionalTeamContext: () => undefined }))
jest.mock('@/core/lib/api/entities', () => ({ fetchWithTeam: (url: string, init?: RequestInit) => mockFetch(url, init) }))

import { hookError, type HookError } from '@/core/hooks/hook-error'
import { hookErrorMessage } from '@/core/hooks/hook-error-message'
import { useEntityMutations } from '@/core/hooks/useEntityMutations'
import { useEntityQuery, useEntityOne } from '@/core/hooks/useEntityQuery'
import { useTeamMembers } from '@/core/hooks/useTeamMembers'
import { useTeamInvitations } from '@/core/hooks/useTeamInvitations'

const entityConfig = { slug: 'tasks', names: { plural: 'tasks', singular: 'task' } } as never
const fail = (status: number, body: unknown = {}) => Promise.resolve(new Response(JSON.stringify(body), { status }))

const wrapper = ({ children }: { children: ReactNode }) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

beforeEach(() => {
  mockFetch.mockReset()
  global.fetch = ((url: string, init?: RequestInit) => mockFetch(url, init)) as unknown as typeof fetch
})

const codeOf = async (promise: Promise<unknown>) => promise.then(() => null, (error) => error as HookError)
async function queryError(hook: () => { error: unknown }) {
  const { result } = renderHook(hook, { wrapper })
  await waitFor(() => expect(result.current.error).toBeTruthy())
  return result.current.error as HookError
}

describe('hooks throw a typed error and keep the English message', () => {
  test('useEntityMutations', async () => {
    mockFetch.mockImplementation(() => fail(500))
    const { result } = renderHook(() => useEntityMutations({ entityConfig }), { wrapper })
    const cases: Array<[() => Promise<unknown>, string, string]> = [
      [() => result.current.create({}), 'ENTITY_CREATE_FAILED', 'Failed to create'],
      [() => result.current.update({ id: '1', data: {} }), 'ENTITY_UPDATE_FAILED', 'Failed to update'],
      [() => result.current.delete('1'), 'ENTITY_DELETE_FAILED', 'Failed to delete'],
      [() => result.current.bulkDelete(['1']), 'ENTITY_BULK_DELETE_FAILED', 'Failed to bulk delete'],
    ]
    for (const [run, code, message] of cases) {
      const error = await codeOf(run())
      expect(error).toBeInstanceOf(Error)
      expect(error).toMatchObject({ name: 'HookError', code, message, status: 500 })
    }
  })

  test('useEntityMutations keeps the message the API sent', async () => {
    mockFetch.mockImplementation(() => fail(400, { error: 'Titulo requerido', code: 'VALIDATION_ERROR' }))
    const { result } = renderHook(() => useEntityMutations({ entityConfig }), { wrapper })
    const error = await codeOf(result.current.create({}))
    expect(error).toMatchObject({ code: 'ENTITY_CREATE_FAILED', message: 'Titulo requerido', serverMessage: 'Titulo requerido', apiCode: 'VALIDATION_ERROR' })
  })

  test('useEntityQuery and useEntityOne', async () => {
    mockFetch.mockImplementation(() => fail(500))
    expect(await queryError(() => useEntityQuery({ entityConfig }))).toMatchObject({ code: 'ENTITY_LIST_FAILED', message: 'Failed to fetch tasks', status: 500 })
    expect(await queryError(() => useEntityOne(entityConfig, '1'))).toMatchObject({ code: 'ENTITY_FETCH_FAILED', message: 'Failed to fetch task' })
    mockFetch.mockImplementation(() => fail(404))
    const notFound = await queryError(() => useEntityOne(entityConfig, '1'))
    expect(notFound).toMatchObject({ code: 'ENTITY_NOT_FOUND', message: 'task not found', status: 404 })
    expect(hookErrorMessage(notFound, translator(esEntities))).toBe('task no encontrado')
  })

  test('useTeamMembers', async () => {
    mockFetch.mockImplementation(() => fail(500))
    const { result } = renderHook(() => useTeamMembers(), { wrapper })
    expect(await codeOf(result.current.inviteMemberAsync({ email: 'a@b.c', role: 'member' } as never))).toMatchObject({ code: 'TEAM_MEMBER_INVITE_FAILED', message: 'Failed to invite member' })
    expect(await codeOf(result.current.transferOwnershipAsync('u2'))).toMatchObject({ code: 'TEAM_OWNERSHIP_TRANSFER_FAILED', message: 'Failed to transfer ownership' })
    await act(async () => { result.current.updateMemberRole({ memberId: 'm', role: 'admin' } as never) })
    await act(async () => { result.current.removeMember('m') })
    const errors: string[] = []
    result.current.updateMemberRole({ memberId: 'm', role: 'admin' } as never, { onError: (e) => errors.push((e as HookError).code) })
    result.current.removeMember('m', { onError: (e) => errors.push((e as HookError).code) })
    await waitFor(() => expect(errors).toEqual(['TEAM_MEMBER_ROLE_UPDATE_FAILED', 'TEAM_MEMBER_REMOVE_FAILED']))
  })

  test('useTeamInvitations', async () => {
    mockFetch.mockImplementation(() => fail(500))
    const { result } = renderHook(() => useTeamInvitations(), { wrapper })
    expect(await codeOf(result.current.acceptInvitationAsync('tok'))).toMatchObject({ code: 'TEAM_INVITATION_ACCEPT_FAILED', message: 'Failed to accept invitation' })
    expect(await codeOf(result.current.declineInvitationAsync('tok'))).toMatchObject({ code: 'TEAM_INVITATION_DECLINE_FAILED', message: 'Failed to decline invitation' })
  })
})

// A translator over a real catalog, shaped like next-intl's (`t(key, values)` and `t.has(key)`)
function translator(catalog: Record<string, unknown>) {
  const lookup = (key: string) => key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], catalog)
  const t = ((key: string, values: Record<string, string> = {}) =>
    String(lookup(key)).replace(/\{(\w+)\}/g, (_, name) => values[name] ?? '')) as ((key: string, values?: Record<string, string>) => string) & { has: (key: string) => boolean }
  t.has = (key) => typeof lookup(key) === 'string'
  return t
}

describe('the component translates the code', () => {
  const noKeys = translator({})
  const body = { error: 'User is already a member of this team', code: 'ALREADY_MEMBER' }

  test('priority: the API code, then the hook code, then the API text, then the English message', async () => {
    mockFetch.mockImplementation(() => fail(409, body))
    const { result } = renderHook(() => useTeamMembers(), { wrapper })
    const real = await codeOf(result.current.inviteMemberAsync({ email: 'a@b.c', role: 'member' } as never))
    expect(real).toMatchObject({ code: 'TEAM_MEMBER_INVITE_FAILED', apiCode: 'ALREADY_MEMBER', serverMessage: body.error })
    // the real body of the API: the reason in Spanish, not the API's English
    expect(hookErrorMessage(real, translator(esTeams))).toBe('Esta persona ya es miembro del equipo')
    expect(hookErrorMessage(real, translator(enTeams))).toBe('This person is already a member of the team')
    // an API code the catalog does not know falls to the hook's code
    const other = hookError('TEAM_MEMBER_INVITE_FAILED', 'Failed to invite member', { apiCode: 'SOMETHING_NEW', serverMessage: 'English text' })
    expect(hookErrorMessage(other, translator(esTeams))).toBe('No se pudo invitar al miembro')
    // no catalog text (another language): the API's text, then the English message
    expect(hookErrorMessage(real, noKeys)).toBe(body.error)
    expect(hookErrorMessage(hookError('TEAM_MEMBER_REMOVE_FAILED', 'Failed to remove member'), noKeys)).toBe('Failed to remove member')
    expect(hookErrorMessage(new Error('boom'), translator(esTeams), 'fallback')).toBe('boom')
    expect(hookErrorMessage('nope', translator(esTeams), 'fallback')).toBe('fallback')
  })

  test('a code with no catalog text shows the API wording (ENTITY_REQUEST_FAILED)', () => {
    const error = hookError('ENTITY_REQUEST_FAILED', 'Title is taken', { serverMessage: 'Title is taken' })
    expect(hookErrorMessage(error, translator(esEntities))).toBe('Title is taken')
  })

  test('entity codes, with their values', () => {
    const list = hookError('ENTITY_LIST_FAILED', 'Failed to fetch tasks', { values: { entities: 'tareas' } })
    expect(hookErrorMessage(list, translator(esEntities))).toBe('No se pudo cargar la lista de tareas')
    expect(hookErrorMessage(list, translator(enEntities))).toBe('Could not load the list of tareas')
    expect(hookErrorMessage(hookError('ENTITY_FORBIDDEN', 'x'), translator(esEntities))).toBe('No tienes los permisos necesarios para realizar esta acción.')
  })

  test('every code of the type that has a catalog text has it in en and es', () => {
    const keys = (catalog: unknown) => Object.keys((catalog as { errors: Record<string, string> }).errors)
    for (const [en, es] of [[enTeams, esTeams], [enEntities, esEntities]]) expect(keys(es)).toEqual(keys(en))
    expect(keys(esTeams).filter((key) => key.startsWith('TEAM_'))).toHaveLength(9) // 8 hook codes and the API's TEAM_NOT_FOUND
    expect(keys(esEntities).filter((key) => key.startsWith('ENTITY_'))).toHaveLength(12)
  })
})
