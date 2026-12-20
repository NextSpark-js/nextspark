/**
 * @jest-environment node
 *
 * The blog's public layout is part of every public page's prerendered shell. Nothing in it may read the clock
 * uncached while it renders: with Cache Components that stops the whole layout from rendering on the server, the public
 * pages were rendered in the browser only, and a page with request-time content (a post) got React error #419 (#493).
 * The copyright year is read in a cached server component and handed to the client footer as a prop.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'

jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }))
jest.mock('@nextsparkjs/core/lib/base-path', () => ({ withBasePathIfInApp: (p: string) => p }))

import { BlogFooter } from '../../../templates/projects/blog/components/public/BlogFooter'

const labels = { quickLinks: 'Enlaces rápidos', home: 'Inicio', allPosts: 'Todas', dashboard: 'Panel', connect: 'Conecta', rights: 'Todos los derechos reservados.', madeWith: 'Hecho con', by: 'por' }
const blog = join(__dirname, '../../../templates/projects/blog')
const source = (file: string) => readFileSync(join(blog, file), 'utf8')

test('the copyright year is read in a cached function', () => {
  expect(source('components/public/CopyrightYear.tsx')).toMatch(/export async function CopyrightYear\(\)\s*\{\s*'use cache'\n/)
})

test('the public layout is a server component that hands the year to the footer', () => {
  const layout = source('templates/(public)/layout.tsx')
  expect(layout).not.toMatch(/^\s*['"]use client['"]/m)
  expect(layout).toMatch(/year=\{<CopyrightYear \/>\}/)
})

test('the footer does not read the clock and renders the year it is given', () => {
  expect(source('components/public/BlogFooter.tsx')).not.toMatch(/new Date\(|Date\.now\(/)
  expect(renderToStaticMarkup(<BlogFooter blogTitle="My Blog" description="d" labels={labels} year={2031} />)).toContain('© 2031 My Blog. Todos los derechos reservados.')
})

test('the footer\'s fixed texts are the ones it is given, none of them fixed English (#708)', () => {
  const html = renderToStaticMarkup(<BlogFooter blogTitle="My Blog" description="d" labels={labels} authorName="Ana" year={2031} />)
  for (const text of ['Enlaces rápidos', '>Inicio<', '>Todas<', '>Panel<', 'Conecta', 'Hecho con', 'por Ana']) expect(html).toContain(text)
  for (const text of ['Quick Links', 'All Posts', 'Dashboard', 'Connect', 'Made with']) expect(html).not.toContain(text)
})

test('the footer is a server component with no event handler, so the public pages load no JavaScript for it (#708)', () => {
  const footer = source('components/public/BlogFooter.tsx').replace(/\/\*[\s\S]*?\*\//g, '')
  expect(footer).not.toMatch(/^\s*['"]use client['"]/m)
  expect(footer).not.toMatch(/\bon[A-Z]\w*=|\buse(State|Effect)\(/)
})
