/**
 * @jest-environment jsdom
 *
 * #643 - the create team dialog:
 * - the slug follows the name, letter by letter, until the user types in the slug field (it used to stop at the first letter);
 * - a double click on "Create" sends one request;
 * - a slug that is taken says so in the language of the interface (the API's error code, not its English text).
 */
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { CreateTeamDialog } from '@/core/components/teams/CreateTeamDialog'

const mockToast = { success: jest.fn(), error: jest.fn() }
jest.mock('@/core/contexts/TeamContext', () => ({ useTeamContext: () => ({ refreshTeams: jest.fn().mockResolvedValue(undefined) }) }))
jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
jest.mock('sonner', () => ({ toast: { success: (...a: unknown[]) => mockToast.success(...a), error: (...a: unknown[]) => mockToast.error(...a) } }))

let posts: number
let answer: () => Promise<Partial<Response>>

beforeEach(() => {
  posts = 0
  mockToast.success.mockClear()
  mockToast.error.mockClear()
  answer = async () => ({ ok: true, json: async () => ({ data: { id: 'team-new' } }) })
  global.fetch = jest.fn(async () => { posts++; return answer() }) as unknown as typeof fetch
})

const view = () => render(
  <QueryClientProvider client={new QueryClient()}>
    <CreateTeamDialog open onOpenChange={() => {}} />
  </QueryClientProvider>
)
const name = () => screen.getByPlaceholderText('fields.name') as HTMLInputElement
const slug = () => screen.getByPlaceholderText('createTeam.slugPlaceholder') as HTMLInputElement
const type = (el: HTMLInputElement, text: string) => { for (let i = 1; i <= text.length; i++) fireEvent.change(el, { target: { value: text.slice(0, i) } }) }
const submit = () => fireEvent.click(document.querySelector('[data-cy="submit-create-team"]')!)

test('the slug follows the name while it is typed, without accents', () => {
  view()
  type(name(), 'Café Ñandú Tres')
  expect(slug().value).toBe('cafe-nandu-tres')
})

test('a slug the user typed stops following the name', () => {
  view()
  type(name(), 'Equipo')
  fireEvent.change(slug(), { target: { value: 'mi-slug' } })
  type(name(), 'Equipo Tres')
  expect(slug().value).toBe('mi-slug')
})

test('a double click sends one request', async () => {
  let release!: () => void
  answer = () => new Promise(resolve => { release = () => resolve({ ok: true, json: async () => ({ data: { id: 'team-new' } }) }) })
  view()
  type(name(), 'Equipo Tres')
  submit()
  submit()
  await waitFor(() => expect(posts).toBe(1))
  release()
  await waitFor(() => expect(mockToast.success).toHaveBeenCalled())
  expect(posts).toBe(1)
})

test('a taken slug is reported with the catalog text, not the API English', async () => {
  answer = async () => ({ ok: false, json: async () => ({ error: 'Team slug already exists', code: 'SLUG_EXISTS' }) })
  view()
  type(name(), 'Equipo Tres')
  submit()
  await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith('errors.slugExists'))
})

// #744: the per-user team limit (teams.options.maxTeamsPerUser) is said in the language of the interface
test('the team limit is reported with the catalog text, not the API English', async () => {
  answer = async () => ({ ok: false, json: async () => ({ error: 'You can own at most 1 teams', code: 'MAX_TEAMS_REACHED' }) })
  view()
  type(name(), 'Equipo Tres')
  submit()
  await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith('errors.maxTeamsReached'))
})
