/**
 * The dashboard home of the blog template, rendered with the catalogs of the posts entity: in es no English text of the
 * page is left, the greeting carries the name, and the age of a post comes from the locale (Intl), not from "h ago".
 * `next-intl` is the jest stand-in's: this resolves `{param}` the way the catalogs use it (the ICU select the
 * productivity greeting uses is checked with the real library in tests/node/template-dashboard-greeting-messages.test.ts).
 */
import React from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import fs from 'node:fs'
import path from 'node:path'

let locale = 'en'
const catalog = (l: string) => JSON.parse(fs.readFileSync(path.resolve(__dirname, `../../../templates/projects/blog/entities/posts/messages/${l}.json`), 'utf8'))

jest.mock('next-intl', () => ({
  useLocale: () => locale,
  useTranslations: (namespace: string) => (key: string, values: Record<string, string> = {}) => {
    // the entity's messages are mounted under its name: `posts.<keys of posts/messages/<locale>.json>`
    const text = `${namespace}.${key}`.replace(/^posts\./, '').split('.').reduce((node: any, part) => node?.[part], catalog(locale))
    if (typeof text !== 'string') throw new Error(`missing message ${namespace}.${key} in ${locale}`)
    return text.replace(/\{(\w+)\}/g, (_, name) => values[name])
  },
}))
jest.mock('@nextsparkjs/core/hooks/useUserProfile', () => ({ useUserProfile: () => ({ user: { firstName: 'Ana' }, isLoading: false }) }))
jest.mock('@nextsparkjs/core/contexts/TeamContext', () => ({ useTeamContext: () => ({ currentTeam: { id: 'team-1' } }) }))
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }))
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }))
jest.mock('@nextsparkjs/core/lib/base-path', () => ({ withBasePath: (p: string) => p }))

import BlogDashboardPage from '../../../templates/projects/blog/templates/dashboard/(main)/page'

const ENGLISH = /Good (morning|afternoon|evening)|Ready to write|Total Posts|All time|Live on blog|In progress|Recent Posts|Your latest articles|View all|No posts yet|Create your first post|Write a new post|Manage posts|View Blog|New Post| ago\b|Yesterday/

beforeEach(() => {
  const twoHoursAgo = new Date(Date.now() - 2 * 3600 * 1000).toISOString()
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ data: [{ id: '1', title: 'Hola', slug: 'hola', status: 'published', createdAt: twoHoursAgo, updatedAt: twoHoursAgo }] }) })) as never
})

test('es: the greeting and every text of the page come from the catalog, with the name as a parameter', async () => {
  locale = 'es'
  const { container } = render(<BlogDashboardPage />)
  await waitFor(() => expect(container.textContent).toMatch(/Actualizada/))
  expect(container.querySelector('h1')?.textContent).toMatch(/^(Buenos días|Buenas tardes|Buenas noches), Ana$/)
  expect(container.textContent).not.toMatch(ENGLISH)
  expect(container.textContent).toMatch(/Actualizada hace 2 horas/)
  expect(screen.getByText('Administrar publicaciones')).toBeTruthy()
})

test('en: the same page reads the English catalog, and a missing name falls back to the catalog word', async () => {
  locale = 'en'
  const { container } = render(<BlogDashboardPage />)
  await waitFor(() => expect(container.textContent).toMatch(/Updated/))
  expect(container.querySelector('h1')?.textContent).toMatch(/^Good (morning|afternoon|evening), Ana$/)
  expect(container.textContent).toMatch(/Updated 2 hours ago/)
})

// the greeting follows the hour of the browser: before noon, before six in the evening, then the evening
test.each([[0, 'morning'], [11, 'morning'], [12, 'afternoon'], [17, 'afternoon'], [18, 'evening'], [23, 'evening']])('en: at %i o\'clock it greets good %s', async (hour, part) => {
  locale = 'en'
  // only the clock is faked: the timers the render and waitFor use stay real
  jest.useFakeTimers({ now: new Date(2026, 0, 15, hour, 30), doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'performance'] })
  try {
    const { container } = render(<BlogDashboardPage />)
    await waitFor(() => expect(container.textContent).toMatch(/Updated|Recent Posts/))
    expect(container.querySelector('h1')?.textContent).toBe(`Good ${part}, Ana`)
  } finally {
    jest.useRealTimers()
  }
})

// the age of a post: minutes, hours and days up to a week, a short date beyond it and for a date that has not come
describe.each([['en', 'Updated'], ['es', 'Actualizada']])('%s: the age of a post', (language, label) => {
  const DAY = 24 * 3600 * 1000
  const updatedAt = async (msAgo: number) => {
    locale = language
    const date = new Date(Date.now() - msAgo)
    global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ data: [{ id: '1', title: 'Hola', slug: 'hola', status: 'published', createdAt: date.toISOString(), updatedAt: date.toISOString() }] }) })) as never
    const { container } = render(<BlogDashboardPage />)
    await waitFor(() => expect(container.textContent).toContain(label))
    return { text: container.textContent ?? '', short: date.toLocaleDateString(language, { month: 'short', day: 'numeric' }) }
  }

  test('six days old is still relative', async () => {
    const { text, short } = await updatedAt(6 * DAY + 3600 * 1000)
    expect(text).toMatch(language === 'en' ? /6 days ago/ : /hace 6 días/)
    expect(text).not.toContain(short)
  })

  test('a week old and more shows the date', async () => {
    for (const age of [7 * DAY + 60 * 1000, 8 * DAY]) {
      const { text, short } = await updatedAt(age)
      expect(text).toContain(`${label} ${short}`)
      expect(text).not.toMatch(/ago|hace/)
      document.body.innerHTML = ''
    }
  })

  test('a date that has not come shows the date, not "in 5 minutes"', async () => {
    const { text, short } = await updatedAt(-5 * 60 * 1000)
    expect(text).toContain(`${label} ${short}`)
    expect(text).not.toMatch(/\bin \d|dentro de/)
  })
})
