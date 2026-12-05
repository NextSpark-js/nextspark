/**
 * @jest-environment jsdom
 *
 * #596: the team permissions page of the dashboard shows the labels, descriptions and categories of the permissions in
 * the interface language. The page resolves them on the server with the helper of the superadmin matrix (#553), asking
 * for the core's own permissions too, and the matrix only shows the strings it receives.
 */
import React from 'react'
import { render, screen } from '@testing-library/react'

import { localizePermissionTexts } from '../../../src/lib/permissions/permission-texts'
import { CORE_PERMISSIONS_CONFIG } from '../../../src/lib/permissions/system'

const LANGS = ['en', 'es', 'de', 'fr', 'it', 'pt']
const load = (lang: string) => require(`../../../src/messages/${lang}/superadmin.json`)
const lookup = (messages: unknown, key: string): unknown =>
  key.split('.').reduce<unknown>((acc, part) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[part] : undefined), messages)

/** A root translator over the superadmin catalog of a language, as `getTranslations()` gives on the server. */
function translator(lang: string) {
  const messages = { superadmin: load(lang) }
  const t = (key: string) => {
    const text = lookup(messages, key)
    if (typeof text !== 'string') throw new Error(`no string at ${key}`)
    return text
  }
  return Object.assign(t, { has: (key: string) => lookup(messages, key) !== undefined })
}

const core = CORE_PERMISSIONS_CONFIG.systemPermissions.map(p => ({ ...p, source: 'core' }))
const options = { locale: 'es', entities: [] as string[] }

let permissions = core
jest.mock('../../../src/lib/services/permission.service', () => ({
  PermissionService: {
    getMatrix: () => ({ permissions, matrix: Object.fromEntries(permissions.map(p => [p.id, { owner: true }])), roles: ['owner'] }),
    getCategories: () => [...new Set(permissions.map(p => p.category))],
  },
}))
jest.mock('next-intl', () => ({ useTranslations: () => Object.assign((key: string) => key, { has: () => false }) }))

import { PermissionsMatrix } from '../../../src/components/permissions/PermissionsMatrix'

describe('the texts of the core permissions', () => {
  test('are asked for by the dashboard page: label, description and category in Spanish', () => {
    const { texts, categories } = localizePermissionTexts(translator('es'), core, { ...options, core: true })
    expect(texts['teams.remove_member']).toEqual({ label: 'Quitar miembros', description: 'Puede quitar miembros del equipo' })
    expect(texts['media.read'].label).toBe('Ver medios')
    expect(categories).toEqual({ Team: 'Equipo', Settings: 'Configuración', Media: 'Medios' })
  })

  test('are left to the superadmin matrix when the page does not ask for them', () => {
    expect(localizePermissionTexts(translator('es'), core, options)).toEqual({ texts: {}, categories: {} })
  })

  test('a text the project changed is shown as written', () => {
    const changed = [{ ...core[0], label: 'Welcome people', description: 'Own text' }]
    const { texts } = localizePermissionTexts(translator('es'), changed, { ...options, core: true })
    expect(texts).toEqual({})
  })

  test.each(LANGS)('%s names every core permission', (lang) => {
    const t = translator(lang)
    const { texts, categories } = localizePermissionTexts(t, core, { locale: lang, entities: [], core: true })
    for (const p of core) {
      expect(texts[p.id]?.label).toBeTruthy()
      expect(texts[p.id]?.description).toBeTruthy()
    }
    if (lang === 'en') expect(texts['teams.remove_member'].label).toBe('Remove members')
    // only the names that differ from the config's are returned ("Team" is the same word in German and Italian)
    for (const name of Object.values(categories)) expect(typeof name).toBe('string')
    if (lang === 'en') expect(categories).toEqual({})
    for (const category of ['Team', 'Settings', 'Media']) expect(typeof load(lang).rolesMatrix.coreCategories[category]).toBe('string')
  })
})

describe('the matrix of the dashboard', () => {
  test('shows the texts it receives and the written ones for the rest', () => {
    permissions = [...core.slice(0, 2), { id: 'posts.read', label: 'Read posts', description: 'See every post', category: 'Posts', source: 'theme', roles: ['owner'] }] as typeof core
    const texts = localizePermissionTexts(translator('es'), permissions, { ...options, core: true })
    render(<PermissionsMatrix texts={texts} />)
    expect(screen.getByText('Invitar miembros')).toBeInTheDocument()
    expect(screen.getByText('Puede enviar invitaciones a nuevos miembros del equipo')).toBeInTheDocument()
    expect(screen.getByText('Equipo')).toBeInTheDocument()
    expect(screen.queryByText('Invite members')).toBeNull()
    expect(screen.getByText('Read posts')).toBeInTheDocument()
    expect(screen.getByText('Posts')).toBeInTheDocument()
  })

  test('without texts it shows what the registry has', () => {
    permissions = core.slice(0, 1)
    render(<PermissionsMatrix />)
    expect(screen.getByText('Invite members')).toBeInTheDocument()
  })
})

/** The page is a Suspense around an async server component (#678): resolve that component the way the server does. */
async function renderServerPage(Page: () => { props: { children: { type: (props: object) => Promise<React.ReactElement>; props: object } } }) {
  const content = Page().props.children
  return content.type(content.props)
}

describe('the team permissions page', () => {
  test('resolves the texts on the server and gives the tabs and the matrices the Spanish ones', async () => {
    permissions = core
    const es = translator('es')
    jest.doMock('@nextsparkjs/registries/entity-registry', () => ({ ENTITY_REGISTRY: {} }))
    // the index also exports the permission gates, which load the auth client
    jest.doMock('../../../src/components/permissions', () => ({ PermissionsMatrix }))
    jest.doMock('next-intl/server', () => ({
      getLocale: async () => 'es',
      getTranslations: async (namespace?: string) => (namespace ? Object.assign((key: string) => `${namespace}.${key}`, { has: () => false }) : es),
    }))
    const { default: Page } = require('../../../src/routes/dashboard/settings/teams/permissions/page')
    render(await renderServerPage(Page))
    expect(screen.getByRole('tab', { name: 'Equipo' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Medios' })).toBeInTheDocument()
    expect(screen.getAllByText('Quitar miembros').length).toBeGreaterThan(0)
    expect(screen.queryByText('Remove members')).toBeNull()
  })

  test('the tab list wraps instead of widening the page on a phone (#626)', async () => {
    permissions = core
    jest.doMock('@nextsparkjs/registries/entity-registry', () => ({ ENTITY_REGISTRY: {} }))
    jest.doMock('../../../src/components/permissions', () => ({ PermissionsMatrix }))
    jest.doMock('next-intl/server', () => ({
      getLocale: async () => 'es',
      getTranslations: async (namespace?: string) => (namespace ? Object.assign((key: string) => `${namespace}.${key}`, { has: () => false }) : translator('es')),
    }))
    const { default: Page } = require('../../../src/routes/dashboard/settings/teams/permissions/page')
    render(await renderServerPage(Page))
    const tabs = screen.getByRole('tablist')
    // an inline-flex list as wide as its tabs (668 px in English, 852 in Spanish) pushed the page sideways at 375 px
    expect(tabs.className).toContain('flex-wrap')
    expect(tabs.className).toContain('max-w-full')
  })
})
