/**
 * @jest-environment jsdom
 *
 * Two tags removed one right after the other, both refused: two notices. With the real mutation, because TanStack runs
 * the callbacks given to mutate() only for its last call.
 */
import { expect, it, jest } from '@jest/globals'
import { QueryClient, QueryClientProvider, useMutation } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const mockToast = jest.fn()
const mockIdle = { mutateAsync: jest.fn(), mutate: jest.fn(), isPending: false }
jest.mock('../../../../src/hooks/useToast', () => ({ useToast: () => ({ toast: mockToast }) }))
jest.mock('next-intl', () => ({ useTranslations: () => (k: string) => k, useLocale: () => 'en' }))
jest.mock('../../../../src/hooks/useMedia', () => ({
  useUpdateMedia: () => mockIdle,
  useAddMediaTag: () => mockIdle,
  useCreateMediaTag: () => mockIdle,
  useMediaTags: () => ({ data: [] }),
  useMediaItemTags: () => ({ data: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] }),
  useRemoveMediaTag: () => useMutation({
    mutationFn: async ({ tagId }: { tagId: string }) => {
      await new Promise(resolve => setTimeout(resolve, 10))
      throw new Error(`refused ${tagId}`)
    },
  }),
}))

import { MediaDetailPanel } from '../../../../src/components/media/MediaDetailPanel'

it('each failed change has its notice', async () => {
  const media = { id: 'm1', filename: 'a.png', mimeType: 'image/png', fileSize: 10, url: '/a.png', createdAt: new Date().toISOString() } as never
  render(<QueryClientProvider client={new QueryClient()}><MediaDetailPanel media={media} showPreview={false} /></QueryClientProvider>)
  fireEvent.click(screen.getByText('A').querySelector('button')!)
  fireEvent.click(screen.getByText('B').querySelector('button')!)
  await waitFor(() => expect(mockToast).toHaveBeenCalledTimes(2))
  expect(mockToast.mock.calls.map(([t]) => (t as { description: string }).description)).toEqual(['refused a', 'refused b'])
})
