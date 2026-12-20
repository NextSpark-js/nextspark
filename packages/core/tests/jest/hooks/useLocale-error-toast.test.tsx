/**
 * @jest-environment jsdom
 *
 * #712: the toast shown when changing the language fails reads the catalog of the active language.
 */
import { renderHook, act } from '@testing-library/react'
import es from '@/core/messages/es/index'

const mockToastError = jest.fn()
jest.mock('sonner', () => ({ toast: { error: (message: string) => mockToastError(message) } }))
jest.mock('next-intl', () => ({
  useTranslations: (namespace: string) => (key: string) =>
    `${namespace}.${key}`.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), es),
}))
jest.mock('@/core/hooks/useUserProfile', () => ({
  useUserProfile: () => ({ profile: { language: 'es' }, updateProfile: jest.fn().mockRejectedValue(new Error('offline')) }),
}))
jest.mock('@/core/lib/locale-client', () => ({ setUserLocaleClient: jest.fn() }))

import { useLocale } from '@/core/hooks/useLocale'

test('a failed language change toasts the Spanish message, not the English sentence', async () => {
  const errors = jest.spyOn(console, 'error').mockImplementation(() => {})
  const { result } = renderHook(() => useLocale())
  await act(async () => { await result.current.changeLanguage('en').catch(() => {}) })
  expect(mockToastError).toHaveBeenCalledWith(es.settings.profile.form.languageChangeFailed)
  expect(mockToastError).not.toHaveBeenCalledWith('Failed to change language. Please try again.')
  errors.mockRestore()
})
