/**
 * The cards of a public archive link an item to the URL its page answers, `<basePath>/<slug>` (#573): `/blog/<slug>` for
 * posts served under `/blog`, where `/posts/<id>` was a 404 and a failed prefetch on every load.
 */
import { render } from '@testing-library/react'

import { PublicEntityCard } from '@/core/components/public/entities/PublicEntityCard'

const href = (props: { basePath?: string; entityConfig?: unknown }, data: Record<string, unknown>) =>
  render(<PublicEntityCard entityConfig={(props.entityConfig ?? null) as never} entitySlug="posts" basePath={props.basePath} data={data} locale="en" text={key => key} />).container
    .querySelector('a')
    ?.getAttribute('href')

test('an item of an entity served under a base path links to <basePath>/<slug>', () => {
  expect(href({ basePath: '/blog' }, { id: 'post-1', slug: 'why-typescript-won', title: 'Why' })).toBe('/blog/why-typescript-won')
})

test('an entity served at the site root (an empty base path) links to /<slug>', () => {
  expect(href({ basePath: '' }, { id: 'p1', slug: 'about' })).toBe('/about')
})

test('an entity with no base path links to /<entity>/<slug>, and by id when the item has no slug', () => {
  expect(href({}, { id: 'post-1', slug: 'a-post' })).toBe('/posts/a-post')
  expect(href({}, { id: 'post-1', title: 'Untitled' })).toBe('/posts/post-1')
  expect(href({ basePath: '/blog' }, { id: 'post-1' })).toBe('/blog/post-1')
})

test('a nested slug keeps its levels', () => {
  expect(href({ basePath: '/qa' }, { id: 'x', slug: 'block/home' })).toBe('/qa/block/home')
})

describe('a card is a link only where the entity has an item page', () => {
  const config = (extra: Record<string, unknown>) => ({ slug: 'tasks', fields: [{ name: 'title', type: 'text', display: { label: 'Title', showInList: true } }], names: { singular: 'Task', plural: 'Tasks' }, access: { public: true }, ui: { public: { hasArchivePage: true } }, ...extra })
  const card = (entityConfig: unknown) => render(<PublicEntityCard entityConfig={entityConfig as never} entitySlug="tasks" data={{ id: 't1', slug: 'a-task', title: 'A task' }} locale="en" text={key => key} />).container

  test('hasSinglePage: false (the starter tasks): no link and the same content', () => {
    const container = card(config({ ui: { public: { hasArchivePage: true, hasSinglePage: false } } }))
    expect(container.querySelector('a')).toBeNull()
    expect(container.textContent).toContain('A task')
    expect(container.querySelector('.group')).toBeNull()
  })

  test('hasSinglePage: true links to /<entity>/<slug>', () => {
    expect(card(config({ ui: { public: { hasArchivePage: true, hasSinglePage: true } } })).querySelector('a')?.getAttribute('href')).toBe('/tasks/a-task')
  })

  test('a builder entity with a base path links; a builder entity without one does not', () => {
    const builder = { builder: { enabled: true } }
    expect(card(config({ ...builder, access: { public: true, basePath: '/blog' } })).querySelector('a')).not.toBeNull()
    expect(card(config(builder)).querySelector('a')).toBeNull()
  })
})
