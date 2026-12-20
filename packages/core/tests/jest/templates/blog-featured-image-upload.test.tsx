/**
 * @jest-environment jsdom
 *
 * The blog's featured image upload (#717): the file goes to the media library through core's `useMediaUpload` and the post
 * gets the URL the server answers, never a `blob:` URL (which only exists in the author's tab); progress and errors are
 * shown in the language of the dashboard.
 */
import { act, fireEvent, render as rtlRender, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

let mockLocale: 'en' | 'es' = 'en'
jest.mock('next-intl', () => ({
  useLocale: () => mockLocale,
  useTranslations: (ns: string) => {
    if (ns === 'media') return (key: string, values?: Record<string, unknown>) => `media.${key}${values ? JSON.stringify(values) : ''}`
    return jest.requireActual('./helpers/blog-intl').blogIntl(mockLocale).useTranslations(ns)
  },
}))
jest.mock('next/image', () => ({ __esModule: true, default: (props: { src: string; alt: string }) => <img src={props.src} alt={props.alt} /> }))

import { FeaturedImageUpload } from '../../../templates/projects/blog/components/editor/FeaturedImageUpload'

const render = (ui: React.ReactElement) => rtlRender(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>)
const cy = (name: string) => document.querySelector(`[data-cy="${name}"]`) as HTMLElement
const file = (name = 'cover.png', type = 'image/png', size = 1000) => {
  const f = new File(['x'], name, { type })
  Object.defineProperty(f, 'size', { value: size })
  return f
}
const choose = async (f: File) => { await act(async () => { fireEvent.change(cy('featured-image-input'), { target: { files: [f] } }) }) }

const fetchMock = jest.fn()
let finishUpload: (r: unknown) => void
const createObjectURL = jest.fn(() => 'blob:never')
beforeEach(() => {
  mockLocale = 'en'
  createObjectURL.mockClear()
  Object.assign(URL, { createObjectURL })
  fetchMock.mockReset().mockImplementation((url: string, init?: { method?: string }) => {
    if (!init?.method) return Promise.resolve({ ok: true, json: async () => ({ data: { directUpload: false } }) }) // capabilities: the server upload
    return new Promise(resolve => { finishUpload = resolve })
  })
  global.fetch = fetchMock as unknown as typeof fetch
})

test('uploads the file to the media library and hands the page the URL the server answers, not a blob: URL', async () => {
  const onChange = jest.fn()
  render(<FeaturedImageUpload value="" onChange={onChange} />)
  await choose(file())
  await waitFor(() => expect(cy('featured-image-loading')).not.toBeNull())
  expect(cy('featured-image-progress').textContent).toBe('Uploading 0%')
  expect(onChange).not.toHaveBeenCalled()

  await act(async () => { finishUpload({ ok: true, json: async () => ({ data: { urls: ['/uploads/cover.png'], media: [], count: 1, storage: 'local' } }) }) })
  await waitFor(() => expect(onChange).toHaveBeenCalledWith('/uploads/cover.png'))
  expect(createObjectURL).not.toHaveBeenCalled()
  const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')!
  expect(post[0]).toMatch(/\/api\/v1\/media\/upload$/)
  expect((post[1].body as FormData).get('files')).toBeInstanceOf(File)
})

test('an upload the server refuses shows its message and changes nothing', async () => {
  const onChange = jest.fn()
  render(<FeaturedImageUpload value="" onChange={onChange} />)
  await choose(file())
  await act(async () => { finishUpload({ ok: false, status: 413, json: async () => ({ error: 'File too large for this storage' }) }) })
  await waitFor(() => expect(cy('featured-image-error')?.textContent).toBe('File too large for this storage'))
  expect(onChange).not.toHaveBeenCalled()
})

test('a file that is not an image, or is over 5 MB, is refused in the page language before any request', async () => {
  const onChange = jest.fn()
  render(<FeaturedImageUpload value="" onChange={onChange} />)
  await choose(file('a.pdf', 'application/pdf'))
  expect(cy('featured-image-error').textContent).toBe('Please select an image file')
  await choose(file('big.png', 'image/png', 6 * 1024 * 1024))
  expect(cy('featured-image-error').textContent).toBe('Image must be less than 5MB')
  expect(fetchMock).not.toHaveBeenCalled()
})

test('in Spanish the dropzone and the progress read from the es catalog', async () => {
  mockLocale = 'es'
  render(<FeaturedImageUpload value="" onChange={jest.fn()} />)
  expect(cy('featured-image-dropzone').textContent).toContain('Haz clic para subir')
  await choose(file())
  await waitFor(() => expect(cy('featured-image-progress').textContent).toBe('Subiendo 0%'))
})

test('a stored path or URL shows as the preview; a blob: value left by an older version shows the dropzone', () => {
  const { unmount } = render(<FeaturedImageUpload value="/uploads/cover.png" onChange={jest.fn()} />)
  expect(cy('featured-image-preview').querySelector('img')!.getAttribute('src')).toContain('/uploads/cover.png')
  unmount()
  render(<FeaturedImageUpload value="blob:http://localhost/x" onChange={jest.fn()} />)
  expect(cy('featured-image-preview')).toBeNull()
  expect(cy('featured-image-dropzone')).not.toBeNull()
})
