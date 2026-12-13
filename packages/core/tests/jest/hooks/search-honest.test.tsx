/**
 * @jest-environment jsdom
 *
 * #712: the top bar search shows no plan limit ("0/10") on an entity, names the system pages in the active language,
 * and lists a settings page only when the dashboard config has it enabled.
 */
import { renderHook, act } from '@testing-library/react'
import en from '@/core/messages/en/index'
import es from '@/core/messages/es/index'

let mockMessages: Record<string, unknown> = en
let mockDisabledPages: string[] = []

const read = (key: string) => key.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), mockMessages)
const translators = new Map<string, unknown>()
jest.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: (namespace: string) => {
    const cached = translators.get(namespace + (mockMessages === en ? 'en' : 'es'))
    if (cached) return cached
    const t = (key: string, values: Record<string, unknown> = {}) => {
      const message = read(`${namespace}.${key}`)
      if (typeof message !== 'string') return `${namespace}.${key}`
      return message.replace(/\{(\w+)\}/g, (_: string, name: string) => String(values[name] ?? ''))
    }
    translators.set(namespace + (mockMessages === en ? 'en' : 'es'), t)
    return t
  },
}))
const mockUser = { id: 'u1', role: 'member', email: 'a@x.com' }
jest.mock('@/core/hooks/useAuth', () => ({ useAuth: () => ({ user: mockUser }) }))
jest.mock('@/core/lib/permissions/hooks', () => ({ useOptionalPermission: () => true }))
jest.mock('@/core/lib/config/config-client', () => ({ isSettingsPageEnabled: (key: string) => !mockDisabledPages.includes(key) }))
const task = { slug: 'tasks', enabled: true, names: { singular: 'Task', plural: 'Tasks' }, icon: { name: 'Check' }, ui: { features: { searchable: true } } }
jest.mock('@/core/lib/entities/registry.client', () => ({ getEnabledEntities: () => [task] }))
jest.mock('@/core/lib/entities/queries', () => ({ getEntityRegistry: () => ({}) }))

import { useEntitySearch } from '@/core/hooks/useEntitySearch'

async function search(query: string) {
  jest.useFakeTimers()
  const { result } = renderHook(() => useEntitySearch())
  act(() => { result.current.setQuery(query) })
  await act(async () => { jest.advanceTimersByTime(1000) })
  jest.useRealTimers()
  return result.current.results
}

beforeEach(() => { mockMessages = en; mockDisabledPages = [] })

test('an entity result carries no plan limit', async () => {
  const results = await search('task')
  expect(results.find(r => r.id === 'entity-tasks')).toBeDefined()
  expect(results.some(r => 'limitInfo' in r)).toBe(false)
})

test('the system pages read their title and group from the catalog of the language', async () => {
  mockMessages = es
  const results = await search('perfil')
  const profile = results.find(r => r.id === 'profile')!
  expect(profile.title).toBe(es.dashboard.search.pages.profile.title)
  expect(profile.categoryLabel).toBe(es.dashboard.search.categories.settings)
  expect(profile.title).not.toBe(en.dashboard.search.pages.profile.title)
})

test('a settings page the config disables is not a result', async () => {
  expect((await search('settings')).some(r => r.id === 'security')).toBe(true)
  mockDisabledPages = ['security']
  expect((await search('settings')).some(r => r.id === 'security')).toBe(false)
})
