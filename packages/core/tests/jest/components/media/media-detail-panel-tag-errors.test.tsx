/**
 * @jest-environment jsdom
 *
 * A tag that cannot be added, removed or created shows the (already translated) error, like the other writes of the panel.
 */
import { describe, expect, it, jest, beforeEach } from '@jest/globals'
import { fireEvent, render, screen } from '@testing-library/react'

const toast = jest.fn()
jest.mock('../../../../src/hooks/useToast', () => ({ useToast: () => ({ toast }) }))
jest.mock('next-intl', () => ({ useTranslations: () => (k: string) => k, useLocale: () => 'en' }))
// the popover content is always mounted, so the create-tag field can be reached without a portal
jest.mock('../../../../src/components/ui/popover', () => ({
  Popover: ({ children }: any) => <div>{children}</div>,
  PopoverTrigger: ({ children }: any) => <>{children}</>,
  PopoverContent: ({ children }: any) => <div>{children}</div>,
}))

// every mutation fails: `mutate(vars, { onSuccess?, onError })` reports the same error the provider has already translated
const fail = (error: Error) => ({ mutate: (_v: unknown, o?: { onError?: (e: Error) => void }) => o?.onError?.(error), isPending: false })
let createSucceeds = false
const error = new Error('Sin conexión')
jest.mock('../../../../src/hooks/useMedia', () => ({
  useUpdateMedia: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useMediaTags: () => ({ data: [{ id: 'free', name: 'Free' }] }),
  useMediaItemTags: () => ({ data: [{ id: 'used', name: 'Used' }] }),
  useAddMediaTag: () => fail(error),
  useRemoveMediaTag: () => fail(error),
  useCreateMediaTag: () => ({
    isPending: false,
    mutate: (_name: string, o?: { onSuccess?: (t: { id: string }) => void; onError?: (e: Error) => void }) =>
      createSucceeds ? o?.onSuccess?.({ id: 'new' }) : o?.onError?.(error),
  }),
}))

import { MediaDetailPanel } from '../../../../src/components/media/MediaDetailPanel'

const media = { id: 'm1', filename: 'a.png', mimeType: 'image/png', fileSize: 10, url: '/a.png', createdAt: new Date().toISOString() } as never
const shown = () => expect(toast).toHaveBeenCalledWith({ title: 'upload.error', description: 'Sin conexión', variant: 'destructive' })

beforeEach(() => { toast.mockClear(); createSucceeds = false })

describe('MediaDetailPanel: a failed tag write shows the error', () => {
  it('removing a tag', () => {
    render(<MediaDetailPanel media={media} showPreview={false} />)
    fireEvent.click(screen.getByText('Used').querySelector('button')!)
    shown()
  })

  it('adding an existing tag', () => {
    render(<MediaDetailPanel media={media} showPreview={false} />)
    fireEvent.click(screen.getByText('Free'))
    shown()
  })

  it('creating a tag: with Enter and with the button', () => {
    render(<MediaDetailPanel media={media} showPreview={false} />)
    const input = screen.getByPlaceholderText('tags.createPlaceholder')
    fireEvent.change(input, { target: { value: 'New' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    shown()
    expect(toast).toHaveBeenCalledTimes(1)
    fireEvent.click(input.nextElementSibling!)
    expect(toast).toHaveBeenCalledTimes(2)
  })

  it('the tag was created but could not be added to the file: with Enter and with the button', () => {
    createSucceeds = true
    render(<MediaDetailPanel media={media} showPreview={false} />)
    const input = screen.getByPlaceholderText('tags.createPlaceholder')
    fireEvent.change(input, { target: { value: 'New' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    shown()
    fireEvent.change(input, { target: { value: 'New' } })
    fireEvent.click(input.nextElementSibling!)
    expect(toast).toHaveBeenCalledTimes(2)
  })
})
