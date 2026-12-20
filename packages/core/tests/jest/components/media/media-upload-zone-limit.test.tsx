/**
 * @jest-environment jsdom
 *
 * #660: the upload zone refused every file over 10 MB itself (a default of its own), whatever the media config allows. It has no limit
 * unless it is given one, and each file is judged by the limit its type has on the server.
 */
import { describe, expect, it, jest } from '@jest/globals'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const toast = jest.fn()
jest.mock('../../../../src/hooks/useToast', () => ({ useToast: () => ({ toast }) }))
jest.mock('next-intl', () => {
  const media = require('../../../../src/messages/en/media.json')
  return {
    useTranslations: () => (key: string, values: Record<string, unknown> = {}) =>
      (key.split('.').reduce((node: any, part) => node[part], media) as string).replace(/\{(\w+)\}/g, (_, name) => String(values[name])),
  }
})

import { MediaUploadZone } from '../../../../src/components/media/MediaUploadZone'

const MB = 1024 * 1024
const capabilities = { directUpload: false, supportedTypes: ['image/png', 'video/mp4'], maxFileSize: '10MB', maxVideoSize: '50MB' }

function setup() {
  const posts: string[] = []
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    if (url.includes('check-duplicates')) return Response.json({ data: { duplicates: [] } })
    if (init?.method === 'POST') {
      posts.push(url)
      return Response.json({ data: { urls: [], media: [], count: 1, storage: 'local' } })
    }
    return Response.json({ data: capabilities })
  }) as never
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MediaUploadZone />
    </QueryClientProvider>,
  )
  const input = document.querySelector('input[type=file]') as HTMLInputElement
  const pick = (type: string, size: number) =>
    fireEvent.change(input, { target: { files: [Object.defineProperty(new File(['x'], 'clip', { type }), 'size', { value: size })] } })
  return { posts, pick }
}

describe('MediaUploadZone limit', () => {
  it('states no limit of its own: not 10 MB', async () => {
    setup()
    expect(screen.queryByText(/Maximum file size/)).toBeNull()
  })

  it('uploads a video allowed above 10 MB, and still refuses an image above its limit with the named message', async () => {
    const { posts, pick } = setup()
    pick('video/mp4', 15 * MB)
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(toast).not.toHaveBeenCalledWith(expect.objectContaining({ variant: 'destructive' }))

    pick('image/png', 15 * MB)
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'destructive', description: 'File clip is too large. Maximum size is 10MB.' })))
    expect(posts).toHaveLength(1)
  })
})
