import { describe, expect, it, jest } from '@jest/globals'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useMediaUpload } from '../../../src/hooks/useMediaUpload'

jest.mock('next-intl', () => {
  // the real English messages, so the assertions read what a user would
  const media = require('../../../src/messages/en/media.json')
  return {
    useTranslations: () => (key: string, values: Record<string, unknown> = {}) =>
      (key.split('.').reduce((node: any, part) => node[part], media) as string).replace(/\{(\w+)\}/g, (_, name) => String(values[name])),
  }
})

describe('useMediaUpload', () => {
  it('surfaces the upload error message (MediaUploadZone shows it in a toast)', async () => {
    const message = 'Media storage is not configured: set BLOB_READ_WRITE_TOKEN'
    global.fetch = jest.fn().mockResolvedValue(
      Response.json({ success: false, error: message, code: 'STORAGE_NOT_CONFIGURED' }, { status: 503 })
    ) as never
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
    )
    const { result } = renderHook(() => useMediaUpload(), { wrapper })

    result.current.mutate([new File(['x'], 'x.png', { type: 'image/png' })])

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.error?.message).toBe(message)
  })

  it('a file over the limit (413 FILE_TOO_LARGE) says the limit from the message catalog (#656)', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      Response.json({ success: false, error: 'File too large. English text of the API.', code: 'FILE_TOO_LARGE', details: { maxSize: '10MB' } }, { status: 413 })
    ) as never
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
    )
    const { result } = renderHook(() => useMediaUpload(), { wrapper })

    result.current.mutate([new File(['x'], 'x.png', { type: 'image/png' })])

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.error?.message).toBe('The file is too large. The maximum size is 10MB.')
  })
})
