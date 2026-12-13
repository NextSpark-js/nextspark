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
import esSettings from '../../../src/messages/es/settings.json'
import enTeams from '../../../src/messages/en/teams.json'
import enEntities from '../../../src/messages/en/entities.json'
import enSettings from '../../../src/messages/en/settings.json'

const mockFetch = jest.fn<(url: string, init?: RequestInit) => Promise<Response>>()
jest.mock('@/core/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' }, isLoading: false, signOut: jest.fn() }) }))
jest.mock('@/core/hooks/useTeam', () => ({ useTeam: () => ({ teamId: 't1' }) }))
jest.mock('@/core/contexts/TeamContext', () => ({ useOptionalTeamContext: () => undefined }))
jest.mock('@/core/lib/api/entities', () => ({ fetchWithTeam: (url: string, init?: RequestInit) => mockFetch(url, init) }))

import { hookError, type HookError } from '@/core/hooks/hook-error'
import { hookErrorMessage } from '@/core/hooks/hook-error-message'
import { useEntityMutations } from '@/core/hooks/useEntityMutations'
import { useEntityQuery, useEntityOne } from '@/core/hooks/useEntityQuery'
import { useUserProfile } from '@/core/hooks/useUserProfile'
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
    mockFetch.mockImplementation(() => fail(400, { error: 'Titulo requerido' }))
    const { result } = renderHook(() => useEntityMutations({ entityConfig }), { wrapper })
    const error = await codeOf(result.current.create({}))
    expect(error).toMatchObject({ code: 'ENTITY_CREATE_FAILED', message: 'Titulo requerido', serverMessage: 'Titulo requerido' })
  })

  test('useEntityQuery and useEntityOne', async () => {
    mockFetch.mockImplementation(() => fail(500))
    expect(await queryError(() => useEntityQuery({ entityConfig }))).toMatchObject({ code: 'ENTITY_LIST_FAILED', message: 'Failed to fetch tasks', status: 500 })
    expect(await queryError(() => useEntityOne(entityConfig, '1'))).toMatchObject({ code: 'ENTITY_FETCH_FAILED', message: 'Failed to fetch task' })
    mockFetch.mockImplementation(() => fail(404))
    expect(await queryError(() => useEntityOne(entityConfig, '1'))).toMatchObject({ code: 'ENTITY_NOT_FOUND', message: 'task not found', status: 404 })
  })

  test('useUserProfile', async () => {
    mockFetch.mockImplementation(() => fail(500))
    expect(await queryError(() => useUserProfile())).toMatchObject({ code: 'PROFILE_FETCH_FAILED', message: 'Failed to fetch profile' })
    const { result } = renderHook(() => useUserProfile(), { wrapper })
    expect(await codeOf(result.current.updateProfile({}))).toMatchObject({ code: 'PROFILE_UPDATE_FAILED', message: 'Failed to update profile' })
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

  test('es shows Spanish, a language without the key shows the English message, the API message wins', () => {
    const members = hookError('TEAM_MEMBER_REMOVE_FAILED', 'Failed to remove member')
    expect(hookErrorMessage(members, translator(esTeams))).toBe('No se pudo quitar al miembro')
    expect(hookErrorMessage(members, translator(enTeams))).toBe('Could not remove the member')
    expect(hookErrorMessage(members, noKeys)).toBe('Failed to remove member')
    expect(hookErrorMessage(hookError('TEAM_MEMBER_INVITE_FAILED', 'x', { serverMessage: 'Ya es miembro' }), translator(esTeams))).toBe('Ya es miembro')
    expect(hookErrorMessage(new Error('boom'), translator(esTeams), 'fallback')).toBe('boom')
    expect(hookErrorMessage('nope', translator(esTeams), 'fallback')).toBe('fallback')
  })

  test('entities and profile codes, with their values', () => {
    const list = hookError('ENTITY_LIST_FAILED', 'Failed to fetch tasks', { values: { entities: 'tareas' } })
    expect(hookErrorMessage(list, translator(esEntities))).toBe('No se pudo cargar la lista de tareas')
    expect(hookErrorMessage(list, translator(enEntities))).toBe('Could not load the list of tareas')
    const profile = hookError('PROFILE_FETCH_FAILED', 'Failed to fetch profile')
    expect(hookErrorMessage(profile, translator(esSettings), '', 'profile.errors')).toBe('No se pudo cargar tu perfil')
    expect(hookErrorMessage(profile, translator(enSettings), '', 'profile.errors')).toBe('Could not load your profile')
  })

  test('every code of the type has en and es text in its namespace', () => {
    const codes = (catalog: Record<string, unknown>, prefix: string) =>
      Object.keys(catalog).filter((key) => key.startsWith(prefix))
    const ids = [
      ...codes((enTeams as { errors: Record<string, string> }).errors, 'TEAM_'),
      ...codes((enEntities as { errors: Record<string, string> }).errors, 'ENTITY_'),
      ...codes((enSettings as { profile: { errors: Record<string, string> } }).profile.errors, 'PROFILE_'),
    ]
    expect(ids).toHaveLength(17)
    expect(codes((esTeams as { errors: Record<string, string> }).errors, 'TEAM_')).toHaveLength(8)
    expect(codes((esEntities as { errors: Record<string, string> }).errors, 'ENTITY_')).toHaveLength(7)
    expect(codes((esSettings as { profile: { errors: Record<string, string> } }).profile.errors, 'PROFILE_')).toHaveLength(2)
  })
})
